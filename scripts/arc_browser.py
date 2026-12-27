"""What verify-v3-map.py and verify-live-pages.py share: a Chromium with WebGL2, a map that is ready, and a finger."""
from __future__ import annotations

import json
import math
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAP = ROOT / "public" / "map-v3"
CHROMIUM_ARGS = ["--enable-webgl", "--ignore-gpu-blocklist"]
RESCUE, EMERGENCY = "tel:+33479078566", "tel:112"
UCPA = (6.79917, 45.59812)
# UCPA and Arc 1600 at the bottom of the first view, the rest above them.
HOME_PLACES = {
    "UCPA 1600": UCPA,
    "Arc 1600": (6.7945, 45.5955),
    "Arc 1950": (6.826, 45.5726),
    "Arc 2000": (6.8283, 45.5693),
    "Aiguille Rouge": (6.848697, 45.551903),
}


def launch(playwright):
    gpu = ["--use-gl=angle", "--use-angle=metal"] if sys.platform == "darwin" else []
    return playwright.chromium.launch(headless=True, args=[*gpu, *CHROMIUM_ARGS])


def camera(page) -> dict:
    return page.evaluate("() => window.__ARC_MAP_DEBUG__.getCamera()")


def wait_map_ready(page, timeout_s: float = 40.0) -> dict:
    """Loaded, and standing still: a tile that arrives late must not move the ground under a click."""
    page.wait_for_function(
        "() => { const d = window.__ARC_MAP_DEBUG__; return d && d.isLoaded() && d.getStyleLayerIds().length > 10; }", timeout=timeout_s * 1000
    )
    page.wait_for_timeout(500)
    return camera(page)


def settle(page, timeout_s: float = 6.0) -> dict:
    """Until the camera has not moved for a moment."""
    deadline = time.time() + timeout_s
    before = camera(page)
    while time.time() < deadline:
        page.wait_for_timeout(200)
        now = camera(page)
        if now == before:
            return now
        before = now
    return before


def project(page, lng_lat) -> tuple[float, float]:
    at = page.evaluate("(p) => window.__ARC_MAP_DEBUG__.project(p)", list(lng_lat))
    return at["x"], at["y"]


def turned(a: dict, b: dict) -> float:
    """Degrees between two bearings, 0 to 180."""
    return abs((a["bearing"] - b["bearing"] + 180) % 360 - 180)


def turn_to(page, bearing: float) -> dict:
    """Turns until the map stands at this bearing. Which way a drag turns it is read off the map, not assumed."""
    signed = lambda now: (bearing - now["bearing"] + 540) % 360 - 180
    now, sense = camera(page), 1
    for _ in range(12):
        left = signed(now)
        if abs(left) < 4:
            break
        step = max(-100, min(100, left))
        before, now = now, turn(page, sense * step)
        made = (now["bearing"] - before["bearing"] + 540) % 360 - 180
        if made * step < 0:
            sense = -sense
    return now


def drag(page, start, end, button: str = "left") -> dict:
    page.mouse.move(*start)
    page.mouse.down(button=button)
    page.mouse.move(*end, steps=12)
    page.mouse.up(button=button)
    return settle(page)


def turn(page, degrees: float) -> dict:
    """The right button, along an arc around the middle of the screen: that is what the map turns by."""
    size = page.viewport_size
    cx, cy, radius = size["width"] / 2, size["height"] / 2, size["width"] * 0.36
    begin = math.radians(-90 - degrees / 2)
    at = lambda k: (cx + radius * math.cos(begin + math.radians(degrees) * k / 16), cy + radius * math.sin(begin + math.radians(degrees) * k / 16))
    page.mouse.move(*at(0))
    page.mouse.down(button="right")
    for k in range(1, 17):
        page.mouse.move(*at(k))
    # Hold still before letting go, or the map spins on by itself.
    page.wait_for_timeout(200)
    page.mouse.up(button="right")
    return settle(page)


def bring_into_view(page, lng_lat) -> dict:
    """Drags a place that is off the screen, or near its edge, towards the middle."""
    size = page.viewport_size
    cx, cy = size["width"] / 2, size["height"] / 2
    for _ in range(8):
        x, y = project(page, lng_lat)
        dx, dy = cx - x, cy - y
        if abs(dx) < size["width"] * 0.25 and abs(dy) < size["height"] * 0.25:
            break
        shorten = min(1, size["width"] * 0.35 / max(abs(dx), 1), size["height"] * 0.3 / max(abs(dy), 1))
        drag(page, (cx, cy), (cx + dx * shorten, cy + dy * shorten))
    return camera(page)


def zoom_to(page, lng_lat, zoom: float) -> dict:
    """The wheel, over the place itself, as a person would."""
    bring_into_view(page, lng_lat)
    for _ in range(40):
        if camera(page)["zoom"] >= zoom:
            break
        page.mouse.move(*project(page, lng_lat))
        page.mouse.wheel(0, -240)
        page.wait_for_timeout(60)
    return settle(page)


def box(page, selector: str) -> dict:
    return page.locator(selector).first.bounding_box()


def overlap(a: dict | None, b: dict | None) -> bool:
    if a is None or b is None:
        return False
    return a["x"] < b["x"] + b["width"] and b["x"] < a["x"] + a["width"] and a["y"] < b["y"] + b["height"] and b["y"] < a["y"] + a["height"]


def home_places_off_screen(page) -> list[str]:
    size = page.viewport_size
    margin = 8
    out = []
    for name, place in HOME_PLACES.items():
        x, y = project(page, place)
        if not (margin <= x <= size["width"] - margin and margin <= y <= size["height"] - margin):
            out.append(f"{name} ({x:.0f}, {y:.0f})")
    return out


def pistes(name: str | None = None, grade: str | None = None) -> list[dict]:
    features = json.loads((MAP / "pistes.geojson").read_text())["features"]
    return [f for f in features if (name is None or f["properties"]["name"] == name) and (grade is None or f["properties"]["grade"] == grade)]


def card(page):
    return page.locator(".map-root section[role='dialog']")


def tap_piste(page, name: str, grade: str) -> bool:
    """Taps along a run, until the card that opens is its own and not that of a lift or a village on top of it."""
    size = page.viewport_size
    tries = 0
    for feature in sorted(pistes(name, grade), key=lambda f: -f["properties"]["lengthM"]):
        line = feature["geometry"]["coordinates"]
        for k in (len(line) // 2, len(line) // 4, 3 * len(line) // 4):
            x, y = project(page, line[k])
            if not (80 < x < size["width"] - 70 and 80 < y < size["height"] - 80):
                continue
            tries += 1
            page.mouse.click(x, y)
            page.wait_for_timeout(200)
            if card(page).count() and card(page).locator("h2").inner_text() == name and card(page).get_by_text("落差").count():
                return True
            if tries > 14:
                return False
    return False


class Watch:
    """Every error in the console, every request that failed, every request to somebody else."""

    def __init__(self, page, base_url: str):
        self.errors: list[str] = []
        self.failed: list[str] = []
        self.external: list[str] = []
        origin = "/".join(base_url.split("/")[:3])
        page.on("console", lambda m: self.errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: self.errors.append(str(e)))
        page.on("requestfailed", lambda r: self.failed.append(f"{r.url} ({r.failure})"))
        page.on("response", lambda r: self.failed.append(f"{r.url} ({r.status})") if r.status >= 400 else None)
        page.on("request", lambda r: self.external.append(r.url) if r.url.startswith("http") and not r.url.startswith(origin + "/") else None)


def service_worker_controls(page) -> bool:
    """Waits until the first visit has put everything into the cache, then loads the page through it once."""
    page.evaluate("async () => { await navigator.serviceWorker.ready; }")
    page.reload(wait_until="domcontentloaded")
    wait_map_ready(page)
    return page.evaluate("() => Boolean(navigator.serviceWorker.controller)")


def dials(page) -> bool:
    return all(page.locator(f"a[href='{tel}']").count() >= 1 for tel in (RESCUE, EMERGENCY))
