#!/usr/bin/env python3
"""
ArcCompass v3 in a real Chromium with WebGL2, against the production build. Run `pnpm build` first.

Six groups that need nothing from each other run at the same time, each in a browser of its own, against one preview
server: free gestures, the close-up turned upside down, taps on the map, the sidebar with its routes, the day without a network, and the screen sizes with
the colour-blind views. Screenshots and report.json go to docs/v3/screenshots. Exits with 1 when any check fails.

  python3 scripts/verify-v3-map.py            everything, about half a minute
  python3 scripts/verify-v3-map.py taps       one group, without touching report.json
"""
from __future__ import annotations

import base64
import json
import math
import os
import signal
import subprocess
import sys
import time
import traceback
import urllib.request
from concurrent.futures import ProcessPoolExecutor

from playwright.sync_api import sync_playwright

from arc_browser import (
    ROOT, UCPA, Watch, box, camera, card, dials, drag, home_places_off_screen, launch, overlap, pistes, project, service_worker_controls, settle, tap_piste,
    turn_to, turned, wait_map_ready, zoom_to,
)

OUT = ROOT / "docs" / "v3" / "screenshots"
PORT = 4199
BASE_URL = f"http://127.0.0.1:{PORT}/les-arcs-compass/"
MORNING = "?now=10:30"
SIDEBAR = "#destination-sidebar"
PHONE = {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2, "has_touch": True, "is_mobile": True}
SE = {**PHONE, "viewport": {"width": 375, "height": 667}}
DESKTOP = {"viewport": {"width": 1440, "height": 900}, "device_scale_factor": 2}


class Group:
    def __init__(self, browser):
        self.browser = browser
        self.checks: list[dict] = []
        self.watches: list[Watch] = []

    def record(self, name: str, ok: bool, detail: str = "") -> None:
        self.checks.append({"name": name, "ok": bool(ok), "detail": detail})

    def open(self, options: dict, query: str = MORNING):
        page = self.browser.new_context(**options).new_page()
        # Everything is local: what is not there after five seconds is not there.
        page.set_default_timeout(5000)
        self.watches.append(Watch(page, BASE_URL))
        self.go(page, query)
        return page

    def go(self, page, query: str = MORNING) -> dict:
        page.goto(BASE_URL + query, wait_until="domcontentloaded")
        return wait_map_ready(page)

    def shot(self, page, name: str) -> None:
        page.screenshot(path=str(OUT / f"{name}.png"))


def is_open(page) -> bool:
    return page.locator(SIDEBAR).get_attribute("data-open") == "true"


def open_sidebar(page) -> None:
    page.locator(".sidebar-trigger button").first.click()
    page.wait_for_timeout(300)


def choose(page, name: str) -> None:
    page.locator(SIDEBAR).get_by_role("button", name=name, exact=True).first.click()
    page.wait_for_timeout(300)


def search(page, query: str) -> None:
    page.locator("#destination-search").fill(query)
    page.locator(f"{SIDEBAR} .place-list button").filter(has_text=query).first.click()
    page.wait_for_timeout(300)


# ---------------------------------------------------------------- free gestures


def gestures(g: Group) -> None:
    page = g.open(PHONE)
    start = camera(page)
    canvas = box(page, "canvas.maplibregl-canvas")
    webgl2 = page.evaluate("() => Boolean(document.querySelector('canvas.maplibregl-canvas').getContext('webgl2'))")
    g.record("mobile-webgl2-canvas", webgl2 and canvas["width"] * canvas["height"] > 300_000, f"webgl2={webgl2}")
    g.record("sidebar-closed-by-default", not is_open(page))
    g.record("top-left-trigger-visible", "想去哪" in page.locator(".sidebar-trigger").inner_text())
    g.record("static-sos-visible", page.locator("#static-sos-link").is_visible())
    g.shot(page, "01-mobile-default-390")

    moved = drag(page, (195, 420), (65, 310))
    page.wait_for_timeout(700)
    later = camera(page)
    far = math.dist(moved["center"], start["center"])
    back = math.dist(later["center"], moved["center"])
    g.record("free-drag-pan-no-snapback", far > 0.008 and back < 0.0005, f"moved={far:.4f} deg, after settling={back:.5f} deg")
    g.shot(page, "04-after-drag-pan")

    rotated = drag(page, (195, 420), (340, 420), "right")
    g.record("free-rotate-bearing", turned(rotated, start) > 20, f"bearing {start['bearing']:.1f} -> {rotated['bearing']:.1f}")
    compass = page.locator("button[aria-label^='当前']")
    label = compass.get_attribute("aria-label")
    g.record("compass-says-where-it-leads", label.endswith("回到默认视角"), label)
    views = []
    for name in (None, "07-flat-2d-compass-toggle", None):
        compass.click()
        views.append(settle(page))
        if name:
            g.shot(page, name)
    scenic = lambda c: turned(c, {"bearing": 143}) < 3 and abs(c["pitch"] - 55) < 3
    say = lambda c: f"bearing={c['bearing']:.1f}, pitch={c['pitch']:.1f}"
    g.record("compass-1st-tap-resets-143-3d", scenic(views[0]), say(views[0]))
    g.record("compass-2nd-tap-toggles-2d-northup", views[1]["pitch"] < 2 and turned(views[1], {"bearing": 0}) < 2, say(views[1]))
    g.record("compass-3rd-tap-returns-3d", scenic(views[2]), say(views[2]))


def close_up(g: Group) -> None:
    page = g.open(PHONE)
    close = zoom_to(page, UCPA, 14.9)
    g.record("free-wheel-zoom-in", close["zoom"] > 14.5, f"zoom={close['zoom']:.2f}")
    g.shot(page, "05-zoomed-in-1600-3d-buildings")
    now = turn_to(page, close["bearing"] + 180)
    g.record("rotated-180-close-up", turned(now, close) > 170, f"bearing {close['bearing']:.1f} -> {now['bearing']:.1f}, turned {turned(now, close):.1f}")
    g.shot(page, "06-rotated-180-arrows-downhill")

    g.go(page)
    high = drag(page, (195, 500), (195, 300), "right")
    g.record("high-pitch-tilt-over-62", 62 < high["pitch"] <= 72, f"pitch={high['pitch']:.1f}")
    g.shot(page, "08-high-pitch-70-horizon")


# ---------------------------------------------------------------- taps on the map


def taps(g: Group) -> None:
    page = g.open(PHONE)
    saule = max(pistes("Bois de Saule", "blue"), key=lambda f: f["properties"]["lengthM"])["geometry"]["coordinates"]
    belvedere = max(pistes("Belvédère", "blue"), key=lambda f: f["properties"]["lengthM"])["geometry"]["coordinates"]
    middle = lambda line: line[len(line) // 2]
    buttons = lambda: [b for b in card(page).get_by_role("button").all_inner_texts() if b]
    controls = page.locator("button[aria-label^='当前']")

    # Before a level: a word about the level, no warning that nobody has asked for. From above, because this run goes down
    # the far side of the ridge.
    controls.click()
    settle(page)
    zoom_to(page, middle(saule), 13.6)
    hit = tap_piste(page, "Bois de Saule", "blue")
    text = card(page).inner_text() if hit else ""
    g.record("unchosen-level-hint", hit and "选了水平后，地图会标出按该水平回不来的雪道" in text and "按当前水平" not in text, f"buttons={buttons() if hit else None}")
    g.shot(page, "09c-unchosen-level-hint")
    if hit:
        card(page).get_by_role("button", name="选水平").click()
        page.wait_for_timeout(350)
    g.record("hint-opens-level-picker", is_open(page) and page.get_by_role("group", name="最高难度").is_visible())
    page.get_by_role("button", name="蓝道以内").click()
    page.wait_for_timeout(200)
    g.record("mobile-drawer-hides-map-buttons", not controls.is_visible() and not page.locator(".maplibregl-ctrl-attrib").is_visible() and not card(page).is_visible())
    page.locator(f"{SIDEBAR} button[aria-label='关闭']").click()
    page.wait_for_timeout(350)

    # The card has waited, and now it warns.
    warned = card(page).count() == 1 and card(page).locator("h2").inner_text() == "Bois de Saule"
    alert = card(page).get_by_role("alert")
    ink = alert.evaluate("(e) => getComputedStyle(e).backgroundColor") if alert.count() else None
    g.record("trap-card-warns-in-ink", warned and "滑下去回不来" in card(page).inner_text() and ink == "rgb(18, 28, 38)", f"ground={ink}")
    g.record("trap-card-does-not-offer-to-go", warned and buttons() == ["设为起点", "这里关了"], f"buttons={buttons()}")
    g.shot(page, "09b-tap-trap-popover")

    g.go(page)
    zoom_to(page, middle(belvedere), 14.0)
    hit = tap_piste(page, "Belvédère", "blue")
    g.record("tap-piste-opens-its-card", hit and buttons() == ["去这里", "设为起点", "这里关了"], f"buttons={buttons() if hit else None}")
    focused = page.evaluate("() => document.activeElement?.getAttribute('aria-label')")
    g.record("card-takes-the-focus", focused == "关闭卡片", f"focus={focused}")
    g.shot(page, "09-tap-piste-inspect")

    # Gloves tap twice. The second tap must not open the run again.
    at = card(page).get_by_role("button", name="这里关了").bounding_box()
    page.mouse.dblclick(at["x"] + at["width"] / 2, at["y"] + at["height"] / 2)
    page.wait_for_timeout(300)
    closed = lambda: page.evaluate("() => JSON.parse(localStorage.getItem('arc-compass:closed')).ids.length")
    marked = closed()
    g.record("double-tap-stays-closed", marked > 0 and not is_open(page) and buttons() == ["恢复", "设为起点"], f"closed={marked}, buttons={buttons()}")
    card(page).get_by_role("button", name="恢复").click()
    page.wait_for_timeout(200)
    g.record("reopened-by-its-own-word", closed() == 0 and "这里关了" in buttons())


# ---------------------------------------------------------------- the sidebar and its routes


def routes(g: Group) -> None:
    page = g.open(PHONE)
    text = lambda: page.locator(SIDEBAR).inner_text()
    open_sidebar(page)
    g.record("sidebar-opens-on-manual-tap", is_open(page))
    g.shot(page, "11-sidebar-open-mobile")
    page.get_by_role("button", name="蓝道以内").click()
    search(page, "Arc 2000")
    g.record("route-to-arc-2000-shown", "最晚" in text() and page.locator("#route-answer ol li").count() > 3, f"steps={page.locator('#route-answer ol li').count()}")
    g.record("forks-share-a-line", "勿入红道 Arolles、Cachette、Clocheret。" in text())
    settle(page)
    g.shot(page, "12-route-arc2000-sidebar")
    page.locator(f"{SIDEBAR} button[aria-label='关闭']").click()
    page.wait_for_timeout(600)
    settle(page)
    g.shot(page, "13-route-arc2000-on-map")
    open_sidebar(page)
    page.locator("#route-answer ol li button").first.click()
    settle(page)
    g.record("tap-step-closes-mobile-sidebar", not is_open(page))

    open_sidebar(page)
    search(page, "Bois de Saule")
    g.record("bois-de-saule-refused-as-trap", "滑下去回不来" in text() and page.locator("#route-answer ol").count() == 0)
    g.shot(page, "10-trap-refusal-bois-de-saule")

    g.go(page, "?now=15:15")
    g.record("sidebar-still-closed-after-reload", not is_open(page))
    open_sidebar(page)
    choose(page, "Arc 2000")
    choose(page, "交换")
    g.record("return-ucpa-1515-computed", "回 UCPA 1600" in text() and ("前动身" in text() or "最晚" in text() or "Navette" in text()))
    settle(page)
    g.shot(page, "14-return-ucpa-1515")

    g.go(page, "?now=20:00")
    open_sidebar(page)
    choose(page, "Arc 2000")
    links = page.locator(f"{SIDEBAR} a[href='sos.html']").count()
    g.record("after-dark-2000-refused-with-tel", "天黑了" in text() and dials(page) and page.locator("#route-answer ol").count() == 0)
    g.record("one-way-to-sos-in-the-drawer", links == 1, f"links={links}")
    g.shot(page, "15-after-dark-2000")

    # A clock that turns while somebody is on the way: 14:00 in Paris, then the first minute at which leaving is too late.
    live = g.browser.new_context(**PHONE).new_page()
    g.watches.append(Watch(live, BASE_URL))
    live.clock.install(time="2026-12-28T13:00:00Z")
    g.go(live, "")
    open_sidebar(live)
    live.get_by_role("button", name="蓝道以内").click()
    search(live, "Arc 2000")
    live.locator(f"{SIDEBAR} button[aria-label='关闭']").click()
    settle(live)
    before = drag(live, (195, 420), (120, 360))
    summary = live.locator(".sidebar-trigger").inner_text()
    warning = live.locator(SIDEBAR).get_by_text("按原起点现在动身已偏晚；若已在途中请更新出发地")
    minutes = 0
    while minutes < 135 and warning.count() == 0:
        live.clock.fast_forward(5 * 60_000)
        minutes += 5
        live.wait_for_timeout(60)
    after = settle(live)
    same = live.locator(".sidebar-trigger").inner_text() == summary and live.locator("#route-answer ol li").count() > 3
    g.record("clock-keeps-the-way-of-someone-on-it", warning.count() == 1 and same and minutes > 5, f"too late to leave after {minutes} min, still on the map={same}")
    g.record("clock-never-moves-the-camera", math.dist(before["center"], after["center"]) < 1e-6 and before["zoom"] == after["zoom"])
    live.clock.fast_forward((142 - minutes) * 60_000)
    live.wait_for_timeout(200)
    g.record("after-1620-nothing-is-kept", "没有路线" in live.locator(".sidebar-trigger").inner_text() and live.locator("#route-answer ol").count() == 0)


# ---------------------------------------------------------------- the day without a network


def offline(g: Group) -> None:
    page = g.open(PHONE)
    g.record("service-worker-controlling", service_worker_controls(page))
    g.record("zero-external-requests", not g.watches[0].external, f"external={g.watches[0].external[:3]}")
    page.context.set_offline(True)
    page.reload(wait_until="domcontentloaded")
    cam = wait_map_ready(page)
    g.record("offline-cold-start-3d-map", cam["zoom"] > 11, f"zoom={cam['zoom']:.2f}")
    g.shot(page, "17-offline-3d-map")
    page.goto(BASE_URL + "sos.html?from=singlemessage", wait_until="domcontentloaded")
    g.record("offline-sos-wechat-query", dials(page))
    page.context.set_offline(False)

    plain = g.browser.new_context(viewport=PHONE["viewport"], java_script_enabled=False).new_page()
    plain.goto(BASE_URL + "sos.html", wait_until="domcontentloaded")
    g.record("nojs-sos-tel-links", dials(plain))
    g.shot(plain, "18-offline-sos-nojs")
    plain.goto(BASE_URL, wait_until="domcontentloaded")
    notices = [e for e in plain.locator("p").all() if e.is_visible() and "打不开就更新系统或换浏览器；求助在左下角。" in e.inner_text()]
    g.record("nojs-app-is-not-blank", len(notices) == 1 and plain.locator("#static-sos-link").is_visible(), f"notices={len(notices)}")


# ---------------------------------------------------------------- screens and colours

COLOUR_BLIND = {
    "19-deuteranopia-sim": "0.367 0.861 -0.228 0 0  0.280 0.673 0.047 0 0  -0.012 0.043 0.969 0 0  0 0 0 1 0",
    "20-protanopia-sim": "0.152 1.053 -0.205 0 0  0.115 0.786 0.099 0 0  -0.004 -0.048 1.052 0 0  0 0 0 1 0",
}
# The bowl above Arc 2000: green, blue, red and black side by side.
ALL_GRADES = (6.8385, 45.5635)
DIFFERENT = """async (files) => {
  const pixels = await Promise.all(files.map(async (f) => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + f)).blob());
    const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    pen.drawImage(bitmap, 0, 0);
    return pen.getImageData(0, 0, bitmap.width, bitmap.height).data;
  }));
  const share = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 6) n++; return n / (a.length / 4); };
  return [share(pixels[0], pixels[1]), share(pixels[0], pixels[2]), share(pixels[1], pixels[2])];
}"""


def screens(g: Group) -> None:
    pages = {name: g.open(options) for name, options in (("se-375", SE), ("iphone-390", PHONE), ("desktop-1440", DESKTOP))}
    for name, page in pages.items():
        lost = home_places_off_screen(page)
        g.record(f"home-view-frames-ucpa-to-summit-{name}", not lost, f"zoom={camera(page)['zoom']:.2f}, outside={lost}")
    g.shot(pages["se-375"], "02-mobile-se-375")
    for name in ("se-375", "iphone-390"):
        page = pages[name]
        sos, credits = box(page, "#static-sos-link"), box(page, ".maplibregl-ctrl-attrib")
        g.record(f"sos-clear-of-attribution-{name}", credits is not None and credits["width"] < 40 and not overlap(sos, credits), f"sos={sos}, attribution={credits}")
        page.locator(".maplibregl-ctrl-attrib-button").click()
        page.wait_for_timeout(150)
        credits = box(page, ".maplibregl-ctrl-attrib")
        g.record(f"open-attribution-clear-of-sos-{name}", "OpenStreetMap" in page.locator(".maplibregl-ctrl-attrib").inner_text() and not overlap(sos, credits), f"attribution={credits}")
        page.locator(".maplibregl-ctrl-attrib-button").click()
        page.evaluate("() => document.activeElement.blur()")
        page.wait_for_timeout(150)
        g.record(f"attribution-folds-again-{name}", box(page, ".maplibregl-ctrl-attrib")["width"] < 40)

    desk = pages["desktop-1440"]
    g.record("desktop-zoom-buttons-visible", all(desk.locator(f"button[aria-label='{b}']").is_visible() for b in ("放大", "缩小")))
    g.shot(desk, "03-desktop-1440")
    open_sidebar(desk)
    desk.get_by_role("button", name="蓝道以内").click()
    choose(desk, "Arc 2000")
    settle(desk)
    g.shot(desk, "16-desktop-sidebar-route")
    # One Escape closes one thing: the card before the sidebar.
    desk.mouse.click(*project(desk, (6.8487, 45.5519)))
    desk.wait_for_timeout(250)
    opened = card(desk).count() == 1
    desk.keyboard.press("Escape")
    desk.wait_for_timeout(200)
    first = card(desk).count() == 0 and is_open(desk)
    desk.keyboard.press("Escape")
    desk.wait_for_timeout(300)
    g.record("escape-closes-the-card-first", opened and first and not is_open(desk), f"card opened={opened}, sidebar outlived it={first}")

    page = pages["iphone-390"]
    zoom_to(page, ALL_GRADES, 13.3)
    size = page.viewport_size
    on_screen = {}
    for grade in ("green", "blue", "red", "black"):
        spots = page.evaluate("(ps) => ps.map((p) => window.__ARC_MAP_DEBUG__.project(p))", [p for f in pistes(grade=grade) for p in f["geometry"]["coordinates"]])
        on_screen[grade] = sum(0 < s["x"] < size["width"] and 0 < s["y"] < size["height"] for s in spots)
    g.record("colour-blind-frame-has-every-grade", min(on_screen.values()) >= 10, f"points on screen: {on_screen}")
    files = [page.screenshot()]
    for name, matrix in COLOUR_BLIND.items():
        page.evaluate(
            """(matrix) => {
                document.getElementById('cb-sim')?.remove();
                document.body.insertAdjacentHTML('beforeend', `<svg id="cb-sim" width="0" height="0" style="position:absolute"><filter id="cb"><feColorMatrix type="matrix" values="${matrix}"/></filter></svg>`);
                const root = document.querySelector('.map-root');
                root.style.filter = 'none';
                void root.offsetWidth;
                root.style.filter = 'url(#cb)';
            }""",
            matrix,
        )
        page.wait_for_timeout(250)
        files.append(page.screenshot(path=str(OUT / f"{name}.png")))
    shares = page.evaluate(DIFFERENT, [base64.b64encode(f).decode() for f in files])
    g.record("colour-blind-filters-differ", min(shares) > 0.02, "changed pixels: normal/deuteranopia {:.0%}, normal/protanopia {:.0%}, one/other {:.0%}".format(*shares))


GROUPS = {"gestures": gestures, "close_up": close_up, "taps": taps, "routes": routes, "offline": offline, "screens": screens}


def run_group(name: str) -> tuple[str, list[dict], float]:
    began = time.time()
    with sync_playwright() as p:
        browser = launch(p)
        g = Group(browser)
        try:
            GROUPS[name](g)
        except Exception:
            g.record(f"{name}-ran-to-the-end", False, traceback.format_exc(limit=-3))
        errors = [e for w in g.watches for e in w.errors]
        failed = [f for w in g.watches for f in w.failed]
        g.record(f"zero-console-errors-{name}", not errors, f"errors={errors[:4]}")
        g.record(f"zero-failed-requests-{name}", not failed, f"failed={failed[:4]}")
        browser.close()
    return name, g.checks, time.time() - began


def main() -> None:
    wanted = sys.argv[1:] or list(GROUPS)
    unknown = [w for w in wanted if w not in GROUPS]
    if unknown:
        sys.exit(f"No such group: {', '.join(unknown)}. There are: {', '.join(GROUPS)}")
    OUT.mkdir(parents=True, exist_ok=True)
    server = subprocess.Popen(
        ["pnpm", "preview", "--port", str(PORT), "--strictPort", "--host", "127.0.0.1"],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True,
    )
    try:
        deadline = time.time() + 20
        while True:
            if server.poll() is not None:
                sys.exit(f"The preview server stopped. Is port {PORT} taken, or is there no build?")
            try:
                urllib.request.urlopen(BASE_URL, timeout=1.5).close()
                break
            except OSError:
                if time.time() > deadline:
                    raise
                time.sleep(0.2)
        with ProcessPoolExecutor(max_workers=len(wanted)) as pool:
            results = list(pool.map(run_group, wanted))
    finally:
        os.killpg(server.pid, signal.SIGTERM)

    checks = []
    for name, found, seconds in results:
        print(f"\n{name} ({seconds:.0f} s)")
        for c in found:
            print(f"[{'PASS' if c['ok'] else 'FAIL'}] {c['name']}" + (f" — {c['detail']}" if c["detail"] else ""))
        checks += found
    errors = [f"{c['name']}: {c['detail']}" for c in checks if not c["ok"]]
    if len(wanted) == len(GROUPS):
        (OUT / "report.json").write_text(json.dumps({"checks": checks, "errors": errors}, indent=2, ensure_ascii=False) + "\n")
    print(f"\nSUMMARY: {len(checks) - len(errors)}/{len(checks)} checks passed.")
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
