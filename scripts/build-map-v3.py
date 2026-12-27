#!/usr/bin/env python3
"""
Build the v3 map layers and the destination directory from cached ground truth.

    python3 scripts/build-map-v3.py

Pure standard library, no network. Inputs:
    data/raw-cache/les-arcs-{overpass,forests,buildings}.json   OSM (ODbL)
    data/raw-cache/terrarium/12_*.png                           z=12 DEM, about 27 m per cell here
    src/data/les-arcs-graph.json                                the routing graph: never changed here, only linked to
    data/curated-overrides.json                                 hub links

Outputs: public/map-v3/*.geojson and src/data/les-arcs-destinations.json.
Every promise the map relies on is checked at the end; a broken one stops the build before anything is written.
"""
import collections
import json
import math
import re
import struct
import sys
import unicodedata
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / 'data/raw-cache'
OUT = ROOT / 'public/map-v3'
DESTINATIONS = ROOT / 'src/data/les-arcs-destinations.json'

SOUTH, NORTH, WEST, EAST = 45.525, 45.625, 6.745, 6.890
DEG_M = 111_195
COS_LAT = math.cos(math.radians(45.57))  # same constant as build-ski-graph.ts, so lengths compare

LIMIT_KB = {'contours': 350, 'forests': 350, 'buildings': 450}


def fail(message):
    sys.exit(f'build-map-v3: {message}')


def read(path):
    return json.loads((ROOT / path).read_text('utf8'))


def clean(text):
    """One plain space for every run of whitespace: OSM has no-break spaces inside names, and nobody can type those."""
    return ' '.join(text.split())


def to_10(m):
    """A height as people read it. The DEM is not good to the metre."""
    return math.floor(m / 10 + 0.5) * 10


# ------------------------------------------------------------------ geometry
# Points are (lon, lat) everywhere.

def dist(a, b):
    return math.hypot((a[1] - b[1]) * DEG_M, (a[0] - b[0]) * DEG_M * COS_LAT)


def length(pts):
    return sum(dist(a, b) for a, b in zip(pts, pts[1:]))


def in_box(p):
    return WEST <= p[0] <= EAST and SOUTH <= p[1] <= NORTH


def project_on(p, a, b):
    """Nearest point to p on segment ab: (distance in metres, t)."""
    ax, ay = (b[0] - a[0]) * COS_LAT, b[1] - a[1]
    len2 = ax * ax + ay * ay
    t = 0 if len2 == 0 else max(0, min(1, ((p[0] - a[0]) * COS_LAT * ax + (p[1] - a[1]) * ay) / len2))
    return dist(p, (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))), t


def simplify(pts, tol):
    """Douglas-Peucker, tolerance in metres. Iterative: contours are long."""
    if len(pts) < 3:
        return list(pts)
    keep = {0, len(pts) - 1}
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        worst, at = tol, None
        for k in range(i + 1, j):
            d, _ = project_on(pts[k], pts[i], pts[j])
            if d > worst:
                worst, at = d, k
        if at is not None:
            keep.add(at)
            stack += [(i, at), (at, j)]
    return [pts[k] for k in sorted(keep)]


def simplify_ring(ring, tol):
    """A closed ring has no natural ends: cut it at the vertex farthest from the first one."""
    far = max(range(len(ring)), key=lambda k: dist(ring[0], ring[k]))
    if far == 0:
        return ring
    return simplify(ring[:far + 1], tol)[:-1] + simplify(ring[far:], tol)


def smooth(pts, closed):
    """One Laplacian pass: every vertex moves half way to the middle of its neighbours."""
    if len(pts) < 4:
        return pts
    ring = pts[:-1] if closed else pts
    n = len(ring)
    out = [
        ring[i] if not closed and i in (0, n - 1) else tuple(
            0.5 * ring[i][k] + 0.25 * (ring[i - 1][k] + ring[(i + 1) % n][k]) for k in (0, 1))
        for i in range(n)
    ]
    return out + [out[0]] if closed else out


def chaikin(pts):
    out = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        out += [(0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]), (0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1])]
    return out + [pts[-1]]


def area_m2(ring):
    """Signed; positive = counter-clockwise."""
    x0, y0 = ring[0]
    xy = [((x - x0) * DEG_M * COS_LAT, (y - y0) * DEG_M) for x, y in ring]
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(xy, xy[1:])) / 2


def inside(p, ring):
    hit = False
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        if (y0 > p[1]) != (y1 > p[1]) and p[0] < (x1 - x0) * (p[1] - y0) / (y1 - y0) + x0:
            hit = not hit
    return hit


def clip_ring(ring):
    """Sutherland-Hodgman against the resort box."""
    pts = ring[:-1]
    for axis, limit, sign in ((0, WEST, 1), (0, EAST, -1), (1, SOUTH, 1), (1, NORTH, -1)):
        out = []
        for a, b in zip(pts, pts[1:] + pts[:1]):
            a_in, b_in = sign * (a[axis] - limit) >= 0, sign * (b[axis] - limit) >= 0
            if a_in:
                out.append(a)
            if a_in != b_in:
                t = (limit - a[axis]) / (b[axis] - a[axis])
                out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
        pts = out
        if not pts:
            return []
    return pts + pts[:1]


def rounded(pts, digits=5):
    """Quantise and drop the repeats that creates."""
    out = []
    for x, y in pts:
        q = [round(x, digits), round(y, digits)]
        if not out or out[-1] != q:
            out.append(q)
    return out


def polygon(outer, holes, tol):
    """RFC 7946 polygon coordinates, or None when nothing is left after simplifying."""
    rings = []
    for ring, ccw in [(outer, True)] + [(h, False) for h in holes]:
        r = rounded(simplify_ring(ring, tol) if tol else ring)
        if len(r) < 4 or area_m2(r) == 0:
            if ccw:
                return None
            continue
        rings.append(r if (area_m2(r) > 0) == ccw else r[::-1])
    return rings


def feature(kind, coordinates, properties):
    return {'type': 'Feature', 'properties': properties, 'geometry': {'type': kind, 'coordinates': coordinates}}


# ----------------------------------------------------------------------- DEM

def decode_png(data):
    """8-bit RGB or RGBA, not interlaced: all that Terrarium tiles use."""
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        fail('a DEM tile is not a PNG')
    at, idat, head = 8, b'', None
    while at < len(data):
        size, tag = struct.unpack('>I4s', data[at:at + 8])
        body = data[at + 8:at + 8 + size]
        if tag == b'IHDR':
            head = struct.unpack('>IIBBBBB', body)
        elif tag == b'IDAT':
            idat += body
        at += 12 + size
    width, height, depth, colour, _, _, interlace = head
    if depth != 8 or colour not in (2, 6) or interlace:
        fail(f'unexpected DEM tile format {head}')
    bpp = 3 if colour == 2 else 4
    raw, stride, prev, rows = zlib.decompress(idat), width * bpp, bytearray(width * bpp), []
    for y in range(height):
        kind = raw[y * (stride + 1)]
        row = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for i in range(stride if kind else 0):
            left = row[i - bpp] if i >= bpp else 0
            up = prev[i]
            if kind == 1:
                add = left
            elif kind == 2:
                add = up
            elif kind == 3:
                add = (left + up) >> 1
            else:
                corner = prev[i - bpp] if i >= bpp else 0
                pa, pb, pc = abs(up - corner), abs(left - corner), abs(left + up - 2 * corner)
                add = left if pa <= pb and pa <= pc else up if pb <= pc else corner
            row[i] = (row[i] + add) & 255
        rows.append(row)
        prev = row
    return width, height, bpp, rows


class Dem:
    ZOOM = 12

    def __init__(self, folder):
        names = {tuple(map(int, re.fullmatch(r'12_(\d+)_(\d+)', f.stem).groups())): f for f in folder.glob('12_*.png')}
        xs, ys = sorted({x for x, _ in names}), sorted({y for _, y in names})
        if len(names) != len(xs) * len(ys) or not names:
            fail('the DEM tiles do not form a full rectangle')
        self.x0, self.y0 = xs[0] * 256, ys[0] * 256
        self.cols, self.rows = len(xs) * 256, len(ys) * 256
        self.z = [[0.0] * self.cols for _ in range(self.rows)]
        for (tx, ty), file in names.items():
            width, height, bpp, rows = decode_png(file.read_bytes())
            if (width, height) != (256, 256):
                fail(f'{file.name} is {width}x{height}')
            for y, row in enumerate(rows):
                line = self.z[ty * 256 - self.y0 + y]
                line[tx * 256 - self.x0:tx * 256 - self.x0 + 256] = [
                    row[i] * 256 + row[i + 1] + row[i + 2] / 256 - 32768 for i in range(0, 256 * bpp, bpp)]
        self.world = 256 << self.ZOOM

    def pixel(self, p):
        """Fractional grid position; whole numbers are cell centres."""
        x = (p[0] + 180) / 360 * self.world
        y = (1 - math.asinh(math.tan(math.radians(p[1]))) / math.pi) / 2 * self.world
        return x - 0.5 - self.x0, y - 0.5 - self.y0

    def lonlat(self, c, r):
        x, y = c + 0.5 + self.x0, r + 0.5 + self.y0
        return x / self.world * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / self.world))))

    def ele(self, p):
        c, r = self.pixel(p)
        if not (0 <= c < self.cols - 1 and 0 <= r < self.rows - 1):
            fail(f'point outside the DEM: {p}')
        i, j = int(r), int(c)
        u, v = r - i, c - j
        a, b = self.z[i], self.z[i + 1]
        return (1 - u) * ((1 - v) * a[j] + v * a[j + 1]) + u * ((1 - v) * b[j] + v * b[j + 1])


# ------------------------------------------------------------------- sources

dem = Dem(RAW / 'terrarium')
overpass = read('data/raw-cache/les-arcs-overpass.json')
building_osm = read('data/raw-cache/les-arcs-buildings.json')['elements']
forest_osm = read('data/raw-cache/les-arcs-forests.json')['elements']
graph = read('src/data/les-arcs-graph.json')
curated = read('data/curated-overrides.json')

osm = overpass['elements']
for e in (*osm, *building_osm, *forest_osm):
    for key in {'name', 'piste:name', 'ref', 'piste:ref'} & e.get('tags', {}).keys():
        e['tags'][key] = clean(e['tags'][key])
xy = {e['id']: (e['lon'], e['lat']) for source in (osm, building_osm, forest_osm) for e in source if e['type'] == 'node'}
ski_ways = {e['id']: e for e in osm if e['type'] == 'way'}
gnode = {n['id']: n for n in graph['nodes']}
gedge = {e['id']: e for e in graph['edges']}
hubs = {h['id']: h for h in graph['hubs']}
gpoint = {n['id']: (n['lon'], n['lat']) for n in graph['nodes']}

notes = []  # printed at the end: everything left out, and every place where two sources disagree
stats = {}


def way_name(tags):
    return tags.get('piste:name') or tags.get('name')


def height_at(p):
    return round(dem.ele(p))


# ------------------------------------------------------------------- pistes

def grade_of(tags):
    """
    OSM difficulty -> colour. Ungroomed `backcountry` runs are natur whatever their difficulty, exactly as in the
    routing graph: a map that shows them black would promise a groomed run the router refuses.
    """
    if tags.get('piste:grooming') == 'backcountry':
        return 'natur'
    return {
        'novice': 'green', 'easy': 'blue', 'intermediate': 'red', 'advanced': 'black', 'expert': 'black',
        'freeride': 'natur', 'extreme': 'natur',
    }.get(tags.get('piste:difficulty'), 'unknown')


def keyed_vertices(way):
    """[(graph key, point)] of an OSM way, with the junctions the graph builder snapped into its segments."""
    pts = [(f'n{i}', xy[i]) for i in way['nodes'] if i in xy]
    for key in snapped.get(way['id'], []):
        best = min(((*project_on(gpoint[key], pts[k][1], pts[k + 1][1]), k) for k in range(len(pts) - 1)))
        if best[0] > 3:
            fail(f'junction {key} is {best[0]:.1f} m away from its way')
        d, t, k = best
        a, b = pts[k][1], pts[k + 1][1]
        pts.insert(k + 1, (key, (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))))
    return pts


def trace(edge, segments):
    """The path of a graph edge along the OSM vertices of its ways, in travel order."""
    near = collections.defaultdict(list)
    for a, b in segments:
        near[a].append(b)
        near[b].append(a)
    start, goal = edge['from'], edge['to']
    best, came, queue = {start: 0.0}, {}, {start}
    while queue:
        here = min(queue, key=best.get)
        queue.remove(here)
        if here == goal:
            break
        for there in near[here]:
            d = best[here] + dist(vertex[here], vertex[there])
            if d < best.get(there, math.inf):
                best[there], came[there] = d, here
                queue.add(there)
    if goal not in best:
        fail(f'edge {edge["id"]} cannot be traced along ways {edge["osmIds"]}')
    path = [goal]
    while path[-1] != start:
        path.append(came[path[-1]])
    return path[::-1]


snapped = collections.defaultdict(list)
for key in gnode:
    if m := re.match(r's(\d+)_', key):
        snapped[int(m[1])].append(key)

vertex = {}
way_keys, area_ways = {}, []
for w in ski_ways.values():
    tags = w.get('tags', {})
    if tags.get('piste:type') != 'downhill':
        continue
    pts = [xy[i] for i in w['nodes'] if i in xy]
    label = f'{way_name(tags) or "(无名)"} [{w["id"]}]'
    if not all(map(in_box, pts)):
        notes.append(('雪道：不完全在范围内（Sainte-Foy / La Rosière / La Plagne）', label))
    elif tags.get('piste:abandoned') == 'yes':
        notes.append(('雪道：OSM 标为已废弃', label))
    elif tags.get('area') == 'yes' or w['nodes'][0] == w['nodes'][-1]:
        area_ways.append(w)
    else:
        way_keys[w['id']] = keyed_vertices(w)
        vertex.update(way_keys[w['id']])

ARROW_MIN_M = 3
pistes, travel = [], {}  # travel: id -> coordinates in skiing order, for the names


def add_piste(pid, keys, tags, osm_ids, edge):
    pts = [vertex[k] for k in keys]
    travel[pid] = keys
    z0, z1 = dem.ele(pts[0]), dem.ele(pts[-1])
    backwards = z0 < z1
    if backwards:
        pts, z0, z1 = pts[::-1], z1, z0
    pistes.append(feature('LineString', rounded(pts, 6), {
        'id': pid,
        'osmId': osm_ids[0],
        'name': edge['name'] if edge else way_name(tags),
        'ref': tags.get('piste:ref') or tags.get('ref'),
        'grade': edge['grade'] if edge else grade_of(tags),
        'lengthM': round(length(pts)),
        'eleStart': round(z0), 'eleEnd': round(z1), 'dropM': round(z0) - round(z1),
        'edgeIds': [edge['id']] if edge else [],
        # Draw an arrow only when this is True. A DEM that contradicts the skiing direction always takes the arrow away.
        # Outside the graph the DEM is nearly the only witness, and below ARROW_MIN_M it cannot tell up from down.
        'flow': not backwards and (edge is not None or z0 - z1 >= ARROW_MIN_M),
    }))
    if backwards and edge and z0 - z1 > 6:
        notes.append(('雪道：27 m DEM 与图的方向相反且高差 > 6 m', f'{edge["name"] or "(无名)"} [{pid}] {z0 - z1:.0f} m'))


piste_edges = [e for e in graph['edges'] if e['kind'] == 'piste']
covered = collections.defaultdict(set)
length_error = 0
for e in piste_edges:
    missing = [i for i in e['osmIds'] if i not in way_keys]
    if missing:
        fail(f'edge {e["id"]} uses ways that are not on the map: {missing}')
    segments = [(a[0], b[0]) for i in e['osmIds'] for a, b in zip(way_keys[i], way_keys[i][1:])]
    keys = trace(e, segments)
    off = abs(length([vertex[k] for k in keys]) - e['lengthM'])
    length_error = max(length_error, off)
    if off > max(3, 0.02 * e['lengthM']):
        fail(f'edge {e["id"]}: traced length is {off:.0f} m off')
    for a, b in zip(keys, keys[1:]):
        covered[frozenset((a, b))].add((a, b))
    tags = ski_ways[e['osmIds'][0]]['tags']
    own = grade_of(tags)
    if own != e['grade']:
        notes.append(('雪道：按任务书映射与图的难度不同，以图为准', f'{e["name"] or "(无名)"} [{e["id"]}] {own} → {e["grade"]}'))
    add_piste(e['id'], keys, tags, e['osmIds'], e)

# What the graph left out is still snow someone can stand on: draw it, linked to nothing.
unlinked = 0
for wid, keyed in way_keys.items():
    keys = [k for k, _ in keyed]
    pairs = list(zip(keys, keys[1:]))
    along = sum(((a, b) in covered[frozenset((a, b))]) - ((b, a) in covered[frozenset((a, b))]) for a, b in pairs)
    if along == 0:
        along = 1 if dem.ele(vertex[keys[0]]) >= dem.ele(vertex[keys[-1]]) else -1
    run, part = [], 0
    for a, b in pairs + [(None, None)]:
        if a is not None and not covered[frozenset((a, b))]:
            run = run or [a]
            run.append(b)
        elif run:
            if length([vertex[k] for k in run]) >= 3:
                add_piste(f'osm-{wid}' + (f'.{part}' if part else ''), run if along > 0 else run[::-1], ski_ways[wid]['tags'], [wid], None)
                part += 1
                unlinked += 1
            run = []

AREA_SAME = 0.8


def metres_inside(ring):
    """Metres of routed piste inside a ring, by grade. Sampled every 5 m or so."""
    inside_m = collections.Counter()
    (w, e), (south, n) = ((min(c), max(c)) for c in zip(*ring))
    for f in pistes:
        if not f['properties']['edgeIds']:
            continue
        for a, b in zip(f['geometry']['coordinates'], f['geometry']['coordinates'][1:]):
            if max(a[0], b[0]) < w or min(a[0], b[0]) > e or max(a[1], b[1]) < south or min(a[1], b[1]) > n:
                continue
            size = dist(a, b)
            steps = max(1, round(size / 5))
            for k in range(steps):
                t = (k + 0.5) / steps
                if inside((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])), ring):
                    inside_m[f['properties']['grade']] += size / steps
    return inside_m


# An area takes the colour of the routed line on it. Where the lines on it differ, or there is none, it is plain snow:
# any single colour there would contradict something drawn on top.
piste_areas = []
for w in area_ways:
    ring = [xy[i] for i in w['nodes'] if i in xy]
    ring = ring if ring[0] == ring[-1] else ring + ring[:1]
    coords = polygon(ring, [], 2)
    if not coords:
        continue
    on_it = metres_inside(ring)
    grade, metres = max(on_it.items(), key=lambda x: (x[1], x[0]), default=(None, 0))
    if metres < 10 or metres < AREA_SAME * sum(on_it.values()):
        grade = None
    piste_areas.append(feature('Polygon', coords, {
        'osmId': w['id'], 'name': way_name(w['tags']), 'grade': grade, 'surface': 'graded' if grade else 'neutral'}))


# ------------------------------------------------------------- runs and names

SAME_RUN_M = 300  # closures.ts: clusterRuns


def cluster(items, ends):
    """Pieces that share a sign, split into separate runs like closures.ts, in its order: that settles ties in height."""
    left, runs = list(items), []
    while left:
        run = [left.pop()]
        for a in run:
            close = [b for b in reversed(left) if any(dist(p, q) <= SAME_RUN_M for p in ends(a) for q in ends(b))]
            left = [b for b in left if b not in close]
            run += close
        runs.append(run)
    return runs


def longest_chain(ids):
    """Longest way down through pieces that meet end to start."""
    starts = collections.defaultdict(list)
    for i in ids:
        starts[travel[i][0]].append(i)
    memo = {}

    def down(i, seen):
        if i in memo:
            return memo[i]
        onward = [down(j, seen | {i}) for j in starts[travel[i][-1]] if j not in seen and j != i]
        size, chain = max(onward, default=(0, []))
        result = (size + length([vertex[k] for k in travel[i]]), [i] + chain)
        if not seen:
            memo[i] = result
        return result

    return max(down(i, frozenset()) for i in ids)


by_sign = collections.defaultdict(list)
for f in pistes:
    p = f['properties']
    if p['name']:
        by_sign[p['name'], p['grade']].append(p['id'])

NAME_MIN_M = 400
piste_names = []
for (name, grade), ids in sorted(by_sign.items()):
    for run in cluster(sorted(ids), lambda i: (vertex[travel[i][0]], vertex[travel[i][-1]])):
        rank = 1
        while run:
            size, chain = longest_chain(run)
            if rank > 1 and size < NAME_MIN_M:
                break
            keys = travel[chain[0]] + [k for i in chain[1:] for k in travel[i][1:]]
            line = rounded(chaikin(simplify([vertex[k] for k in keys], 6)))
            if len(line) >= 2:
                piste_names.append(feature('LineString', line, {
                    'name': name, 'grade': grade, 'lengthM': round(size), 'rank': rank,
                    'edgeIds': [i for i in chain if i in gedge]}))
            run = [i for i in run if i not in chain]
            rank += 1

# -------------------------------------------------------------------- lifts

PASSENGER = {'cable_car', 'gondola', 'chair_lift', 'mixed_lift', 'drag_lift', 'platter', 't-bar', 'j-bar', 'magic_carpet', 'rope_tow'}
SMALL = {'magic_carpet', 'rope_tow'}
# Declutter tiers, see docs/v3/01: 1 = always, 2 = from z 12.5, 3 = from z 14.
TIER = collections.defaultdict(lambda: 3, {'cable_car': 1, 'gondola': 1, 'funicular': 1, 'mixed_lift': 1, 'chair_lift': 2})

EXPRESS_NOTE = '跨山谷往返 La Plagne（需 Paradiski 通票，本图不含对岸路线）'
lift_edges = {e['osmIds'][0]: e for e in graph['edges'] if e['kind'] == 'lift' and not e['isDownload']}
lifts, stations = [], []
for w in ski_ways.values():
    tags = w.get('tags', {})
    kind = 'funicular' if tags.get('railway') == 'funicular' else tags.get('aerialway')
    if kind is None or kind == 'station':
        continue
    pts, name = [xy[i] for i in w['nodes'] if i in xy], tags.get('name')
    label = f'{name or "(无名)"} [{w["id"]}] {kind}'
    if kind != 'funicular' and kind not in PASSENGER:
        notes.append(('缆车：不载滑雪客', label))
        continue
    if kind == 'funicular' and length(pts) < 1000:
        notes.append(('缆车：缆索铁路的会车岔线 / 站内短轨', label))
        continue
    # The Vanoise Express crosses the valley to La Plagne. It is drawn whole, never routed.
    if not all(map(in_box, pts)) and not (name or '').startswith('Vanoise Express'):
        notes.append(('缆车：不完全在范围内（Sainte-Foy / La Rosière）', label))
        continue
    edge = lift_edges.get(w['id'])
    # Two cables side by side, running both ways across the valley: one place, one name, no up and no down.
    express = (name or '').startswith('Vanoise Express')
    if express:
        name = 'Vanoise Express'
    second = express and any(f['properties']['name'] == name for f in lifts)
    first, last = dem.ele(pts[0]), dem.ele(pts[-1])
    if edge and first > last:
        pts, first, last = pts[::-1], last, first
    if edge and dist(pts[0], gpoint[edge['from']]) > 5:
        fail(f'lift {label} goes up the other way in the graph')
    # Outside the graph the order of the OSM way is the only witness for the direction. When the DEM says the opposite,
    # keep the order and draw no arrow.
    contradicts = not edge and not express and first - last >= ARROW_MIN_M
    if contradicts:
        notes.append(('缆车：OSM 方向与 27 m DEM 相反，保留 OSM 顺序，不画箭头', f'{label} {first:.0f} → {last:.0f} m'))
    lifts.append(feature('LineString', rounded(pts, 6), {
        'id': edge['id'] if edge else f'osm-{w["id"]}',
        'osmId': w['id'], 'name': name, 'aerialway': kind, 'tier': TIER[kind],
        'eleMin': round(min(first, last)), 'eleMax': round(max(first, last)), 'lengthM': round(length(pts)),
        'edgeIds': [i for i in (edge['id'], f'{edge["id"]}~down') if i in gedge] if edge else [],
        'routable': edge is not None,
        'flow': not express and last - first >= ARROW_MIN_M,
        'labelHidden': second,
        'note': EXPRESS_NOTE if express else None,
    }))
    if name:
        for role, p, z in (('bottom', pts[0], first), ('top', pts[-1], last)):
            stations.append(feature('Point', rounded([p], 6)[0], {
                'liftId': lifts[-1]['properties']['id'], 'liftName': name, 'role': 'terminal' if express or contradicts else role,
                'eleM': round(z), 'eleDisplayM': to_10(round(z)), 'aerialway': kind,
                'nodeId': (edge['from'] if role == 'bottom' else edge['to']) if edge else None,
                'labelHidden': second, 'minZoom': 16 if kind in SMALL else 14}))

# ------------------------------------------------------------------- places

SUMMIT_ELE = {'Aiguille Rouge': 3226}  # OSM says 3227; the resort and the hub name say 3226
# A village carries its height in its name, and the DEM reads something else (Arc 1950 stands at 2032 m). Print a number
# next to surveyed peaks and this one pass only.
ELE_HUBS = {'col-de-la-chal'}
places, peaks = [], []


def place(pid, kind, name, p, ele, min_zoom, **more):
    f = feature('Point', rounded([p], 6)[0], {'id': pid, 'kind': kind, 'name': name, 'ele': ele, 'eleDisplayM': ele if kind == 'peak' else to_10(ele),
                                                 'showEle': kind == 'peak' or pid in ELE_HUBS, 'minZoom': min_zoom, **more})
    places.append(f)
    return f


for h in graph['hubs']:
    p = (h['lon'], h['lat'])
    summit = h['id'] == 'aiguille-rouge-summit'
    if h['id'] == 'ucpa-1600':
        p = (6.79917, 45.59812)  # surveyed front door; the graph node is 13 m away
    place(h['id'], 'home' if h['id'] == 'ucpa-1600' else 'hub', h['shortName'], p, 3226 if summit else height_at(p), 0,
          hubId=h['id'], nodeId=h['nodeId'], note=h['name'],
          # The peak of the same name stands on the same spot and carries the label.
          label=not summit)

vallandry = next(e for e in osm if e.get('tags', {}).get('place') and e['tags'].get('name') == 'Vallandry')
vallandry_lift = next(e for e in lift_edges.values() if e['name'] == 'Vallandry')
vallandry_at = (vallandry['lon'], vallandry['lat'])
place('vallandry', 'village', 'Vallandry', vallandry_at, height_at(vallandry_at), 0,
      nodeId=vallandry_lift['from'], note='Peisey-Vallandry', label=True)

for e in sorted((e for e in osm if e.get('tags', {}).get('natural') == 'peak'), key=lambda e: -float(e['tags'].get('ele', 0))):
    name, p = e['tags'].get('name'), (e['lon'], e['lat'])
    if not name or not in_box(p):
        notes.append(('山峰：范围外', name or str(e['id'])))
        continue
    ele = SUMMIT_ELE.get(name) or round(float(e['tags']['ele']))
    linked = hubs['aiguille-rouge-summit'] if name == 'Aiguille Rouge' else None
    peaks.append(place(f'peak-{e["id"]}', 'peak', name, p, ele, 0 if ele >= 3000 or linked else 12.5,
                       nodeId=linked['nodeId'] if linked else None, label=True))

# On the mountain = beside a run, not in a village street. Restaurants of the villages are not ski landmarks.
piste_points = [vertex[k] for keys in way_keys.values() for k, _ in keys]
village_points = [(e['lon'], e['lat']) for e in osm if e.get('tags', {}).get('place') and e['tags'].get('name') in
                  {'Arc 1600', 'Arc 1800', 'Arc 1950', 'Arc 2000', 'Vallandry', 'Plan Peisey'}]
house_points = [xy[w['nodes'][0]] for w in building_osm if w['type'] == 'way' and 'building' in w.get('tags', {})]
FOOD = {'restaurant': '餐厅', 'cafe': '咖啡', 'bar': '酒吧', 'fast_food': '简餐'}
pois = []
for e in sorted(osm + building_osm, key=lambda e: (e['type'] != 'node', e['id'])):
    tags = e.get('tags', {})
    if tags.get('amenity') not in FOOD or not tags.get('name'):
        continue
    p = (e['lon'], e['lat']) if e['type'] == 'node' else None
    if p is None:
        ring = [xy[i] for i in e['nodes'] if i in xy][:-1]
        p = (sum(q[0] for q in ring) / len(ring), sum(q[1] for q in ring) / len(ring))
    if not in_box(p) or min(dist(p, q) for q in piste_points) > 100 or min(dist(p, q) for q in village_points) < 400:
        continue
    if sum(dist(p, q) < 150 for q in house_points) > 12:
        continue
    if any(q['properties']['name'] == tags['name'] and dist(p, q['geometry']['coordinates']) < 80 for q in pois):
        continue
    pois.append(place(f'poi-{e["type"][0]}{e["id"]}', 'poi', tags['name'], p, height_at(p), 14, note=FOOD[tags['amenity']], label=True))

# ----------------------------------------------------------------- contours

MINOR, MAJOR, CONTOUR_FROM, CONTOUR_TO = 50, 200, 1000, 3800
CONTOUR_TOL, CONTOUR_MIN_M = 8, 200


def marching_squares(level, c0, c1, r0, r1):
    """Lines of one height through the DEM cell centres, as closed or open chains of grid positions."""
    level += 1e-4  # no cell centre sits exactly on the line
    z, joints = dem.z, collections.defaultdict(list)

    def cross(edge):
        r, c, down = edge
        a, b = z[r][c], z[r + 1][c] if down else z[r][c + 1]
        t = (level - a) / (b - a)
        return (c, r + t) if down else (c + t, r)

    for r in range(r0, r1):
        for c in range(c0, c1):
            nw, ne, se, sw = z[r][c] > level, z[r][c + 1] > level, z[r + 1][c + 1] > level, z[r + 1][c] > level
            if nw == ne == se == sw:
                continue
            top, right, bottom, left = (r, c, 0), (r, c + 1, 1), (r + 1, c, 0), (r, c, 1)
            hit = [e for e, on in ((top, nw != ne), (right, ne != se), (bottom, sw != se), (left, nw != sw)) if on]
            if len(hit) == 4:  # saddle: the middle of the cell decides which corners join
                middle = (z[r][c] + z[r][c + 1] + z[r + 1][c] + z[r + 1][c + 1]) / 4 > level
                pairs = [(top, right), (bottom, left)] if middle == nw else [(top, left), (bottom, right)]
            else:
                pairs = [tuple(hit)]
            for a, b in pairs:
                joints[a].append(b)
                joints[b].append(a)

    used, lines = set(), []
    # Open lines first, from their ends; what is left are rings.
    for first in [e for e in joints if len(joints[e]) == 1] + list(joints):
        if first in used:
            continue
        chain, here = [first], first
        used.add(first)
        while onward := [e for e in joints[here] if e not in used]:
            here = onward[0]
            used.add(here)
            chain.append(here)
        closed = len(joints[first]) == 2
        lines.append(([dem.lonlat(*cross(e)) for e in chain + chain[:1] * closed], closed))
    return lines


west_px, north_px = dem.pixel((WEST, NORTH))
east_px, south_px = dem.pixel((EAST, SOUTH))
window = math.floor(west_px), math.ceil(east_px), math.floor(north_px), math.ceil(south_px)
contours = []
for level in range(CONTOUR_FROM, CONTOUR_TO + 1, MINOR):
    lines = []
    for pts, closed in marching_squares(level, *window):
        if length(pts) < CONTOUR_MIN_M:
            continue
        pts = smooth(pts, closed)
        line = rounded(simplify_ring(pts, CONTOUR_TOL) if closed else simplify(pts, CONTOUR_TOL))
        if len(line) >= 2:
            lines.append(line)
    if lines:
        contours.append(feature('MultiLineString', lines, {'ele': level, 'major': level % MAJOR == 0}))

# ------------------------------------------------------------------ forests

FOREST_TOL, FOREST_MIN_M2 = 12, 1500


def is_forest(tags):
    return tags.get('natural') == 'wood' or tags.get('landuse') == 'forest'


def assemble(ways):
    """Joins the member ways of a multipolygon into closed rings."""
    left, rings = [list(w) for w in ways], []
    while left:
        ring = left.pop()
        while ring[0] != ring[-1]:
            piece = next((w for w in left if ring[-1] in (w[0], w[-1])), None)
            if piece is None:
                break
            left.remove(piece)
            ring += (piece if piece[0] == ring[-1] else piece[::-1])[1:]
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append([xy[i] for i in ring])
        else:
            notes.append(('森林：多边形关系无法闭合', str(len(ring))))
    return rings


forest_ways = {e['id']: e for e in forest_osm if e['type'] == 'way'}
shapes, outer_members = [], set()
for r in (e for e in forest_osm if e['type'] == 'relation' and is_forest(e.get('tags', {}))):
    roles = {role: [m['ref'] for m in r['members'] if m['type'] == 'way' and (m['role'] or 'outer') == role] for role in ('outer', 'inner')}
    outer_members.update(roles['outer'])  # some carry the forest tag too: drawn alone, they would fill the clearings
    outers = assemble([forest_ways[i]['nodes'] for i in roles['outer'] if i in forest_ways])
    inners = assemble([forest_ways[i]['nodes'] for i in roles['inner'] if i in forest_ways])
    shapes += [(outer, [h for h in inners if inside(h[0], outer)]) for outer in outers]
for w in forest_ways.values():
    if is_forest(w.get('tags', {})) and w['id'] not in outer_members and w['nodes'][0] == w['nodes'][-1]:
        shapes.append(([xy[i] for i in w['nodes']], []))
forests = []
for outer, holes in shapes:
    outer = clip_ring(outer)
    if len(outer) < 4 or abs(area_m2(outer)) < FOREST_MIN_M2:
        continue
    holes = [h for h in map(clip_ring, holes) if len(h) >= 4 and abs(area_m2(h)) >= FOREST_MIN_M2]
    if coords := polygon(outer, holes, FOREST_TOL):
        forests.append(feature('Polygon', coords, {}))

# ---------------------------------------------------------------- buildings

VILLAGE_MIN_ELE, NEAR_SKI_M, STOREY_M, DEFAULT_M, HUT_M = 1150, 300, 3.2, 10, 4
UCPA_WAY = 771611248  # OSM: name=UCPA Les Arcs, 57 route des Écureuils
LOW_TYPES = {'garage', 'garages', 'shed', 'roof', 'carport', 'service', 'hut', 'transformer_tower', 'greenhouse', 'terrace'}


def number(text):
    m = re.match(r'\s*(\d+(?:[.,]\d+)?)', text or '')
    return float(m[1].replace(',', '.')) if m else None


ski_points = list(gpoint.values())
buildings = []
for w in building_osm:
    tags = w.get('tags', {})
    if w['type'] != 'way' or tags.get('building', 'no') in ('no', 'ruins', 'construction') or w['nodes'][0] != w['nodes'][-1]:
        continue
    ring = [xy[i] for i in w['nodes'] if i in xy]
    if len(ring) < 4 or not in_box(ring[0]) or dem.ele(ring[0]) < VILLAGE_MIN_ELE or min(dist(ring[0], q) for q in ski_points) > NEAR_SKI_M:
        continue
    size = abs(area_m2(ring))
    coords = polygon(ring, [], 0.6)
    if size < 12 or not coords:
        continue
    levels = number(tags.get('building:levels'))
    height = number(tags.get('height')) or (levels * STOREY_M if levels else HUT_M if size < 40 or tags['building'] in LOW_TYPES else DEFAULT_M)
    props = {'height': round(height, 1)}
    if tags.get('name'):
        props['name'] = tags['name']
    if w['id'] == UCPA_WAY:
        props['isUcpa'] = True
    buildings.append(feature('Polygon', coords, props))

# ------------------------------------------------------------- destinations

lift_kind = {f['properties']['id']: f['properties']['aerialway'] for f in lifts}

SIDE_ZH = {'front': 'Arc 1600 / 1800 一侧', 'back': 'Arc 1950 / 2000 一侧', 'peisey': 'Peisey-Vallandry 一侧', 'villaroger': 'Villaroger 一侧'}
GRADE_ZH = {'green': '绿道', 'blue': '蓝道', 'red': '红道', 'black': '黑道', 'natur': "未压雪 Natur'", 'unknown': '难度未知的雪道'}
LIFT_ZH = {'gondola': '厢式缆车', 'cable_car': '大缆车', 'funicular': '缆索火车', 'chair_lift': '吊椅', 'drag_lift': '拖牵', 'mixed_lift': '混合缆车', 'magic_carpet': '魔毯'}
HUB_ZH = {
    'ucpa-1600': '家 · UCPA 正门', 'arc-1600-front': '村子 · 缆索火车站', 'arc-1800-mille8': '村子 · Villards 缆车站', 'arc-1950': '村子 · 村口',
    'arc-2000-bowl': '村子 · Varet 缆车下站', 'col-de-la-chal': '观景鞍部 · Transarc II 上站', 'plan-peisey': '村子 · Vanoise Express 站',
    'aiguille-rouge-summit': '最高点 · 3226 m · 从缆车上站还要走一小段', 'villaroger-base': '山谷村子 · 缆车下站',
}


def fold(text):
    """What the search box compares: no accents, no case, no punctuation."""
    plain = unicodedata.normalize('NFKD', text.replace('œ', 'oe').replace('Œ', 'OE'))
    return ' '.join(re.findall(r'[a-z0-9\u4e00-\u9fff]+', ''.join(c for c in plain if not unicodedata.combining(c)).lower()))


def km(m):
    return f'{m / 1000:.1f} km' if m >= 1000 else f'{max(10, round(m / 10) * 10)} m'


def ele_of(node_id):
    return height_at(gpoint[node_id])


destinations = []


def destination(did, kind, name, about, node, at=None, ele=None, end=None, side=None, edge_ids=(), **more):
    """
    `node` is where the router sends you: the door, the bottom of a lift, the top of a run. `end` is the other end.
    The side of the mountain tells two runs of one name apart, but it is not searchable: "1600" would match half the list.
    """
    lon, lat = at or gpoint[node]
    start = ele_of(node) if ele is None else ele
    finish = ele_of(end) if end else None
    destinations.append({
        'id': did, 'kind': kind, 'name': name, 'subtitle': f'{about} · {SIDE_ZH[side]}' if side else about,
        'grade': None, 'aerialway': None, 'nodeId': node, 'endNodeId': end, 'hubId': None, 'edgeIds': sorted(edge_ids),
        'lon': lon, 'lat': lat, 'eleM': start,
        'eleStart': start if end else None, 'eleEnd': finish, 'lengthM': None, 'dropM': abs(start - finish) if end else None,
        **more, 'search': fold(f'{name} {about}')})


# One place, one point and one height: the label on the map and the entry in the list are the same feature.
for f in places:
    p = f['properties']
    if p['kind'] in ('home', 'hub', 'village'):
        hub = p.get('hubId')
        destination(f'hub:{hub}' if hub else f'village:{p["id"]}', p['kind'], p['name'], HUB_ZH[hub] if hub else '村子 · Vallandry 缆车下站',
                    p['nodeId'], at=f['geometry']['coordinates'], ele=p['ele'], hubId=hub)

def flood_from_hubs(a, b):
    near = collections.defaultdict(list)
    for e in graph['edges']:
        near[e[a]].append(e[b])
    seen, queue = set(), [h['nodeId'] for h in graph['hubs']]
    while queue:
        n = queue.pop()
        if n not in seen:
            seen.add(n)
            queue += near[n]
    return seen


reachable, returning = flood_from_hubs('from', 'to'), flood_from_hubs('to', 'from')
RUN_MIN_M, RUN_MIN_DROP_M, TOW_MIN_M = 150, 15, 160
left_out = set()  # edges with a name that are drawn and can be closed, but are no place to go


def leave_out(reason, text, edge_ids):
    left_out.update(edge_ids)
    notes.append((f'目的地：{reason}', text))


for e in sorted((e for e in lift_edges.values() if e['name']), key=lambda e: (fold(e['name']), e['id'])):
    low, high = to_10(ele_of(e['from'])), to_10(ele_of(e['to']))
    ids = [i for i in (e['id'], f'{e["id"]}~down') if i in gedge]
    if e['lengthM'] < TOW_MIN_M and not (e['from'] in reachable and e['to'] in returning):
        leave_out('没有连到主要枢纽的小拖牵，不进目录', f'{e["name"]} [{e["id"]}] {e["lengthM"]:.0f} m', ids)
        continue
    destination(f'lift:{e["id"]}', 'lift', e['name'], f'{LIFT_ZH[e["liftType"]]} · {low} → {high} m', e['from'], end=e['to'], side=e['side'],
                edge_ids=ids, lengthM=round(e['lengthM']), aerialway=lift_kind[e['id']])

# The same rule as closures.ts/runSummaryForEdge: one sign is one run, and its top is the highest start anything leads to.
signs = collections.defaultdict(list)
for e in piste_edges:
    if e['name']:
        signs[e['name'], e['grade']].append(e)
for (name, grade), pieces in sorted(signs.items(), key=lambda s: (fold(s[0][0]), s[0][1])):
    for run in cluster(pieces, lambda e: (gpoint[e['from']], gpoint[e['to']])):
        starts = [e['from'] for e in run]
        top = max([n for n in starts if n in reachable] or starts, key=lambda n: gnode[n]['ele'])
        bottom = min((e['to'] for e in run), key=lambda n: gnode[n]['ele'])
        side = collections.Counter()
        for e in run:
            side[e['side']] += e['lengthM']
        ids = sorted(e['id'] for e in run)
        size, high, low = round(sum(e['lengthM'] for e in run)), ele_of(top), ele_of(bottom)
        if size < RUN_MIN_M or high - low < RUN_MIN_DROP_M or top == bottom:
            leave_out(f'雪道碎片，短于 {RUN_MIN_M} m 或落差小于 {RUN_MIN_DROP_M} m，不进目录', f'{name} {GRADE_ZH[grade]} [{ids[0]}] {size} m / {high - low} m', ids)
            continue
        destination(f'piste:{ids[0]}', 'piste', name, f'{GRADE_ZH[grade]} · {to_10(high)} → {to_10(low)} m · {km(size)}', top, end=bottom,
                    side=side.most_common(1)[0][0], edge_ids=ids, grade=grade, lengthM=size)

# Findable on the map, but the graph has no way there. Kept apart, so nothing can route to them by accident.
view_only = [
    {'id': f['properties']['id'], 'kind': 'peak', 'name': f['properties']['name'], 'subtitle': f'山峰 · {f["properties"]["ele"]} m · 只能看，没有路线',
     'lon': f['geometry']['coordinates'][0], 'lat': f['geometry']['coordinates'][1], 'eleM': f['properties']['ele'], 'search': fold(f['properties']['name'] + ' 山峰')}
    for f in peaks if f['properties']['nodeId'] is None
]

# --------------------------------------------------------------- invariants

layers = {
    'pistes': pistes, 'piste-names': piste_names, 'piste-areas': piste_areas, 'lifts': lifts, 'stations': stations,
    'places': places, 'contours': contours, 'forests': forests, 'buildings': buildings,
}


def positions(coords):
    if isinstance(coords[0], (int, float)):
        yield coords
    else:
        for c in coords:
            yield from positions(c)


for name, features in layers.items():
    if not features:
        fail(f'{name} is empty')
    for f in features:
        g = f['geometry']
        every = list(positions(g['coordinates']))
        if not every or any(len(p) != 2 or not all(map(math.isfinite, p)) for p in every):
            fail(f'{name}: broken geometry {f["properties"]}')
        lines = {'LineString': [g['coordinates']], 'MultiLineString': g['coordinates']}.get(g['type'], [])
        if any(len(line) < 2 for line in lines) or g['type'] == 'Polygon' and any(len(r) < 4 or r[0] != r[-1] for r in g['coordinates']):
            fail(f'{name}: degenerate geometry {f["properties"]}')

ids = [f['properties']['id'] for f in pistes + lifts]
if len(set(ids)) != len(ids):
    fail('duplicate feature ids')
downhill = sum(dem.ele(f['geometry']['coordinates'][0]) >= dem.ele(f['geometry']['coordinates'][-1]) - 0.05 for f in pistes)
arrow_lifts = [f for f in lifts if f['properties']['flow'] or f['properties']['routable']]
uphill = sum(dem.ele(f['geometry']['coordinates'][0]) <= dem.ele(f['geometry']['coordinates'][-1]) + 0.05 for f in arrow_lifts)
if downhill != len(pistes) or uphill != len(arrow_lifts):
    fail(f'orientation: {downhill}/{len(pistes)} pistes down, {uphill}/{len(arrow_lifts)} lifts up')
linkable = {e['id'] for e in graph['edges'] if e['kind'] in ('piste', 'lift')}
linked = {i for f in pistes + lifts for i in f['properties']['edgeIds']}
if linked != linkable:
    fail(f'edges without a line: {sorted(linkable - linked)[:5]}, lines without an edge: {sorted(linked - linkable)[:5]}')
if any(f['properties']['grade'] != gedge[i]['grade'] for f in pistes for i in f['properties']['edgeIds']):
    fail('the map and the router disagree on a grade')
if len(hubs) != 9 or len(peaks) != 18:
    fail(f'{len(hubs)} hubs, {len(peaks)} peaks')
if sum('isUcpa' in f['properties'] for f in buildings) != 1:
    fail('the UCPA building is missing')
# A route is highlighted by edge id, without a search: a piste edge is its own feature, a lift edge is what stands before `~`.
if any(i.split('~')[0] != f['properties']['id'] for f in pistes + lifts for i in f['properties']['edgeIds']):
    fail('an edge id does not lead to its feature')
if any(f['properties']['flow'] and f['properties']['dropM'] < ARROW_MIN_M for f in pistes if not f['properties']['edgeIds']):
    fail('an arrow on a level piste that only the DEM can orient')
crossing = [f['properties'] for f in lifts if (f['properties']['name'] or '').startswith('Vanoise Express')]
if len(crossing) != 2 or any(p['flow'] or p['routable'] or not p['note'] for p in crossing) or sum(not p['labelHidden'] for p in crossing) != 1:
    fail('the Vanoise Express needs two cables, one label and no arrow')
if any(f['properties']['showEle'] != (f['properties']['kind'] == 'peak' or f['properties']['id'] == 'col-de-la-chal') for f in places):
    fail('a height is printed where it must not be, or missing where it must be')
if len({d['id'] for d in destinations}) != len(destinations) or any(n not in gnode for d in destinations for n in (d['nodeId'], d['endNodeId'] or d['nodeId'])):
    fail('destination ids')
for d in destinations:
    if d['kind'] == 'piste' and not (d['nodeId'] != d['endNodeId'] and d['eleStart'] > d['eleEnd'] and gnode[d['nodeId']]['ele'] > gnode[d['endNodeId']]['ele']):
        fail(f'piste destination does not go down: {d["id"]} {d["name"]} {d["eleStart"]} → {d["eleEnd"]} m')
wanted = {e['id'] for e in graph['edges'] if e['name'] and e['kind'] in ('piste', 'lift')}
listed = {i for d in destinations for i in d['edgeIds']}
if missing := wanted - listed - left_out:
    fail(f'named edges neither listed nor left out on purpose: {sorted(missing)[:5]}')
if listed & left_out:
    fail(f'edges both listed and left out: {sorted(listed & left_out)[:5]}')

# ------------------------------------------------------------------- output


def dump(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf8')


files = {OUT / f'{name}.geojson': dump({'type': 'FeatureCollection', 'features': features}) for name, features in layers.items()}
files[DESTINATIONS] = dump({
    'meta': {'osmSnapshot': overpass['osm3s']['timestamp_osm_base'], 'attribution': '© OpenStreetMap contributors (ODbL)',
             'elevation': 'Terrarium z12, about 27 m per cell'},
    'destinations': destinations, 'viewOnly': view_only})
for path, body in files.items():
    if odd := {c for c in body.decode('utf8') if c.isspace() and c != ' '}:
        fail(f'{path.name} has whitespace nobody can type: {sorted(map(ascii, odd))}')
    if len(body) > LIMIT_KB.get(path.stem, math.inf) * 1024:
        fail(f'{path.name} is {len(body) / 1024:.0f} KB, limit {LIMIT_KB[path.stem]} KB')
OUT.mkdir(parents=True, exist_ok=True)
for path, body in files.items():
    path.write_bytes(body)

counts = {OUT / f'{name}.geojson': len(features) for name, features in layers.items()} | {DESTINATIONS: len(destinations)}
print(f'{"file":<30}{"features":>9}{"KB":>8}{"gzip KB":>9}')
for path, body in files.items():
    print(f'{path.name:<30}{counts[path]:>9}{len(body) / 1024:>8.1f}{len(zlib.compress(body, 9)) / 1024:>9.1f}')
print(f'{"total":<39}{sum(map(len, files.values())) / 1024:>8.1f}{sum(len(zlib.compress(b, 9)) for b in files.values()) / 1024:>9.1f}\n')

no_arrow = [f for f in pistes if not f['properties']['flow']]
print(f'pistes downhill      {downhill}/{len(pistes)} (100%), {len(pistes) - unlinked} linked + {unlinked} display-only')
print(f'  arrows withheld    {len(no_arrow)} level pieces, {sum(f["properties"]["lengthM"] for f in no_arrow) / 1000:.1f} km, '
      f'largest DEM contradiction {max((f["properties"]["dropM"] for f in no_arrow), default=0)} m')
print(f'  grades             {dict(collections.Counter(f["properties"]["grade"] for f in pistes).most_common())}')
print(f'lifts uphill         {uphill}/{len(arrow_lifts)} (100%) of those with an arrow or a route, {len(lifts)} in all, {sum(f["properties"]["routable"] for f in lifts)} routable, '
      f'{sum(not f["properties"]["flow"] for f in lifts)} without arrow')
print(f'  types              {dict(collections.Counter(f["properties"]["aerialway"] for f in lifts).most_common())}')
print(f'graph edges matched  {len(linked)}/{len(linkable)} piste + lift edges (100%), traced length off by at most {length_error:.1f} m')
print(f'places               {dict(collections.Counter(f["properties"]["kind"] for f in places))}')
print(f'piste areas          {dict(collections.Counter(f["properties"]["grade"] or "neutral" for f in piste_areas).most_common())}')
print(f'destinations         {len(destinations)} {dict(collections.Counter(d["kind"] for d in destinations))}, view only {len(view_only)}')
print(f'geometry             0 NaN, 0 empty, 0 degenerate in {sum(map(len, layers.values()))} features\n')
grouped = collections.defaultdict(list)
for reason, item in notes:
    grouped[reason].append(item)
for reason, items in grouped.items():
    show = len(items) if reason.startswith('目的地') else 12  # what the search cannot find is always listed in full
    print(f'{reason}：{len(items)}\n    {"；".join(items[:show])}{" …" if len(items) > show else ""}')
