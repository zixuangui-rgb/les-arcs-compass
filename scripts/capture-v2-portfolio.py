#!/usr/bin/env python3
"""The screenshot portfolio and the end-to-end proofs of the production build (`pnpm build` first).

Every click is strict: a button that is not there, or that is there twice, stops the run. Nothing is skipped in silence.
Five independent parts run side by side, each in a browser of its own. The report is written only by the parent, and only
when all of them ran: `capture-v2-portfolio.py part_evening` repeats one part while working on it.
"""
import base64
import json
import re
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs/v2/screenshots"
PORT = 4199
BASE = f"http://127.0.0.1:{PORT}/les-arcs-compass/"
WORKERS = 3
# The graphics card of a Mac through Metal: the same picture as in software, ten times as fast, with movement as on a phone.
ANGLE = "metal" if sys.platform == "darwin" else "swiftshader"
MAX_TRIANGLES = 300_000
GUARD_MS = 370
PHONE = {"width": 390, "height": 844}
RESCUE, EMERGENCY = "tel:+33479078566", "tel:112"
FRENCH_CARDS = ["fr-stuck", "fr-injured", "fr-lost", "fr-download"]
WECHAT_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
    "Mobile/15E148 MicroMessenger/8.0.50 NetType/4G Language/zh_CN"
)
# Two starts from which the first step is a long run that ends where nothing leads back. The phone stands on the spot.
ABOVE_LYS = {"latitude": 45.58397, "longitude": 6.84573, "accuracy": 8}
ABOVE_PREMIERS_VIRAGES = {"latitude": 45.55076, "longitude": 6.78893, "accuracy": 8}
IN_ARC_2000 = {"latitude": 45.5693, "longitude": 6.8283, "accuracy": 8}


def check(ok, what):
    if not ok:
        raise AssertionError(what)


class Part:
    """One browser, and everything it has to report."""

    def __init__(self, playwright):
        self.browser = playwright.chromium.launch(
            headless=True, args=["--use-gl=angle", f"--use-angle={ANGLE}", "--enable-webgl", "--ignore-gpu-blocklist"]
        )
        self.errors, self.captures, self.data = [], [], {}

    def page(self, label, expect_blocked=False, moving=True, **options):
        """A context with both listeners on every page it will ever open.

        Where the layout is measured and not the movement, `moving=False` asks for none: the same picture at rest, at once.
        """
        motion = "no-preference" if moving else "reduce"
        ctx = self.browser.new_context(**{"viewport": PHONE, "device_scale_factor": 2, "reduced_motion": motion, **options})
        ctx.set_default_timeout(20_000)

        def listen(page):
            # A script that the proof itself has blocked is reported by the browser as a failed resource, nothing else is let through.
            def on_console(m):
                if m.type == "error" and not (expect_blocked and "ERR_FAILED" in m.text):
                    self.errors.append(f"[{label}] {m.text}")

            page.on("console", on_console)
            page.on("pageerror", lambda e: self.errors.append(f"[{label} pageerror] {e}"))

        ctx.on("page", listen)
        return ctx, ctx.new_page()

    def shot(self, page, name):
        page.screenshot(path=str(OUT / name))
        self.captures.append(name)


def settle(page):
    """The picture is up, nothing moves any more, and the sheets have arrived."""
    # The rest that came before the last tap does not count: that tap may not have drawn its first frame yet.
    page.evaluate("() => { window.__seen = undefined; }")
    page.wait_for_function(
        """() => {
          const s = window.__arcDebug?.getStats();
          const quiet = s && s.frames > 0 && !s.running && document.fonts.status === 'loaded'
            && document.getAnimations().every((a) => a.playState !== 'running');
          const now = performance.now();
          if (!quiet || window.__seen !== s.frames) { window.__seen = s?.frames; window.__since = now; return false; }
          return now - window.__since > 400;
        }""",
        polling=50,
    )


def open_app(page, now):
    page.goto(f"{BASE}?now={now}", wait_until="load")
    settle(page)


def button(scope, name):
    return scope.get_by_role("button", name=name, exact=True)


def tap(target):
    """As a person taps: words that have just appeared ignore a finger for 350 ms, or the second tap of a glove would hit them."""
    target.wait_for()
    target.page.wait_for_timeout(GUARD_MS)
    target.click()


def strip(page, label):
    return page.locator(f'section[aria-label="{label}"]')


def stats(page):
    return page.evaluate("() => window.__arcDebug.getStats()")


def stands_clear(page, place):
    """The place is in the picture and above the mist. Returns both heights in CSS px."""
    at, veil = page.evaluate("(id) => [window.__arcDebug.project(id), window.__arcDebug.getStats().veilTopPx]", place)
    check(at["inFrame"] and at["y"] < veil, f"{place} stands at {at['y']:.0f}px, the mist begins at {veil:.0f}px")
    return {"y": round(at["y"], 1), "mistFrom": round(veil, 1), "liftPx": stats(page)["liftPx"]}


def step_layout(page, width):
    """No box of the current step touches another one, and none leaves the screen."""
    boxes = page.evaluate(
        """() => {
          const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, text: el.textContent }; };
          const strip = document.querySelector('section[aria-label="路线"]');
          return {
            name: box(strip.querySelector('[data-step-name] > span')),
            buttons: [...strip.querySelectorAll('[data-step-row] button')].map(box),
            // What can be read, not the target around it.
            words: [...strip.querySelectorAll('p')].map(box),
            over: strip.scrollWidth - strip.clientWidth,
          };
        }"""
    )
    name = boxes["name"]
    check(name["l"] >= 23 and name["r"] <= width - 23, f"{width}px: {name['text']} runs from {name['l']} to {name['r']}")
    check(boxes["over"] <= 0, f"{width}px: the strip is {boxes['over']}px too wide at {name['text']}")
    for other in boxes["buttons"] + boxes["words"]:
        apart = other["l"] >= name["r"] or other["r"] <= name["l"] or other["t"] >= name["b"] - 0.5 or other["b"] <= name["t"] + 0.5
        check(apart, f"{width}px: {name['text']} runs into {other['text']}")
        check(other["l"] >= 0 and other["r"] <= width, f"{width}px: {other['text']} leaves the screen")
    return name["text"]


def start_route(page, place, origin):
    """Tap the name of a place, 去这里, and say where the way begins."""
    tap(button(page.locator("[data-landmarks]"), place))
    tap(page.get_by_role("button", name="去这里", exact=True))
    tap(button(strip(page, "从哪里出发"), origin))
    settle(page)


# ---------------------------------------------------------------------------------------------------------------------


def part_idle(p):
    """01-06, 13, 14: the mountain at rest."""
    ctx, page = p.page("390")
    open_app(page, "10:30")
    names = page.evaluate("() => window.__arcDebug.landmarks().map((l) => l.name)")
    check("UCPA 1600" in names and len(names) <= 4, f"names on the first picture: {names}")
    button(page.locator("[data-landmarks]"), "UCPA 1600").wait_for()
    p.shot(page, "01-idle-front-390.png")
    for name, here, there in [
        ("02-idle-backbowl-390.png", "前山", "后山"),
        ("03-idle-1800-390.png", "后山", "1800"),
        ("04-idle-peisey-390.png", "1800", "Peisey"),
    ]:
        tap(button(page, f"{here}，去 {there}"))
        settle(page)
        p.shot(page, name)
    tap(button(page, "Peisey，去 前山"))
    settle(page)

    # The keyboard keeps its place when the levels open and close, and the arrows stay with them.
    button(page, "蓝道以内").focus()
    page.keyboard.press("Enter")
    focused = "() => document.activeElement.textContent"
    check(page.evaluate(focused) == "蓝道以内", "focus was lost when the levels opened")
    page.keyboard.press("ArrowRight")
    settle(page)
    p.shot(page, "05-skill-picker-390.png")
    page.keyboard.press("Escape")
    check(page.evaluate(focused) == "蓝道以内", "focus was lost when the levels closed")
    check(button(page, "前山，去 后山").count() == 1, "an arrow key inside the levels moved the mountain")
    tap(button(page, "蓝道以内"))
    tap(button(page, "黑道全山"))
    settle(page)
    p.shot(page, "06-black-runs-390.png")
    ctx.close()

    for label, name, size in [
        ("375", "13-idle-se-375.png", {"viewport": {"width": 375, "height": 667}}),
        ("1440", "14-desktop-1440.png", {"viewport": {"width": 1440, "height": 900}, "device_scale_factor": 1}),
    ]:
        ctx, page = p.page(label, **size)
        open_app(page, "10:30")
        button(page.locator("[data-landmarks]"), "UCPA 1600").wait_for()
        p.shot(page, name)
        ctx.close()


def part_route(p):
    """07, 08, 17: a place, the way there, and every later step at three widths."""
    clear = p.data.setdefault("standsClear", {})
    ctx, page = p.page("390 route")
    open_app(page, "10:30")
    label = button(page.locator("[data-landmarks]"), "Arc 2000")
    label.focus()
    page.keyboard.press("Enter")
    settle(page)
    clear["07-place-surface-390.png"] = {"arc-2000-bowl": stands_clear(page, "arc-2000-bowl")}
    check(label.count() == 0, "the open sheet and the mountain both say Arc 2000")
    check(page.locator(".sky-row button").first.evaluate("(el) => el.closest('[inert]') !== null"), "the row behind the sheet is not inert")
    p.shot(page, "07-place-surface-390.png")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Escape")
    settle(page)
    check(page.evaluate("() => document.activeElement.getAttribute('aria-label')") == "Arc 2000", "focus did not return to the name")

    start_route(page, "Arc 2000", "UCPA 1600")
    clear["08-active-route-390.png"] = {"ucpa-1600": stands_clear(page, "ucpa-1600")}
    p.shot(page, "08-active-route-390.png")
    ctx.close()

    # The way to Plan Peisey has the longest names. Every step, at every width.
    p.data["stepLayout"] = {}
    for width, height in [(390, 844), (375, 667), (320, 568)]:
        ctx, page = p.page(f"{width} steps", moving=False, viewport={"width": width, "height": height}, device_scale_factor=2 if width == 390 else 1)
        open_app(page, "10:30")
        tap(button(page, "前山，去 后山"))
        tap(button(page, "后山，去 1800"))
        tap(button(page, "1800，去 Peisey"))
        settle(page)
        start_route(page, "Plan Peisey", "UCPA 1600")
        route = strip(page, "路线")
        total = int(re.search(r"1 / (\d+)", route.inner_text()).group(1))
        names = [step_layout(page, width)]
        for at in range(2, total + 1):
            tap(button(route, "下一段"))
            route.get_by_text(re.compile(rf"^{at} / {total}")).wait_for()
            names.append(step_layout(page, width))
            check(button(route, "上一段").count() == 1, f"step {at}: no way back")
            check(button(route, "下一段").count() == (1 if at < total else 0), f"step {at}: 下一段")
            if width == 390 and at == 2:
                settle(page)
                p.shot(page, "17-route-step2-390.png")
        check(max(map(len, names)) > 19, f"no long name on this way: {names}")
        p.data["stepLayout"][str(width)] = {"steps": total, "overlaps": 0, "longest": max(names, key=len)}
        ctx.close()


def part_meetup(p):
    """09, 10, 19, and the ticket inside WeChat."""
    ctx, page = p.page("390 meetup")
    open_app(page, "10:30")
    tap(button(page, "前山，去 后山"))
    tap(button(page, "后山，去 1800"))
    settle(page)
    tap(button(page.locator("[data-landmarks]"), "Arc 1800"))
    tap(button(page, "在这里碰头"))
    meet = strip(page, "碰头")
    tap(button(meet, "改"))
    page.get_by_label("A 组出发地", exact=True).select_option("ucpa-1600")
    page.get_by_label("B 组出发地", exact=True).select_option("plan-peisey")
    settle(page)
    clipped = page.locator("select").evaluate_all("(els) => els.filter((e) => e.scrollWidth > e.clientWidth).length")
    check(clipped == 0, "a start is cut off in the list")
    tap(button(meet, "好了"))
    settle(page)
    p.data["standsClear"] = {"09-meetup-dual-390.png": {"arc-1800-mille8": stands_clear(page, "arc-1800-mille8")}}
    cost = stats(page)
    check(0 < cost["triangles"] <= MAX_TRIANGLES, f"09-meetup-dual draws {cost['triangles']} triangles")
    p.data["meetupDual"] = {"triangles": cost["triangles"], "limit": MAX_TRIANGLES, "drawCalls": cost["drawCalls"], "segments": cost["segments"]}
    p.shot(page, "09-meetup-dual-390.png")

    tap(button(meet, "出票"))
    settle(page)
    seen = page.evaluate("() => [...document.querySelectorAll('a')].filter((a) => a.textContent.trim() === 'SOS' && a.getClientRects().length > 0).length")
    check(seen == 0, "SOS is on the picture of the ticket")
    p.shot(page, "10-meetup-ticket-390.png")
    tap(button(page, "关闭"))
    page.locator("a[data-sos-live]").wait_for()
    ctx.close()

    # The same picture as two kinds of eyes see it, by the simulation of the browser itself.
    shot = base64.b64encode((OUT / "09-meetup-dual-390.png").read_bytes()).decode("ascii")
    ctx, page = p.page("colourblind", device_scale_factor=1, viewport={"width": 780, "height": 1688})
    page.set_content(f'<style>*{{margin:0}}img{{display:block;width:780px}}</style><img src="data:image/png;base64,{shot}">')
    page.wait_for_function("() => document.images[0].complete")
    cdp = ctx.new_cdp_session(page)
    views = {}
    for kind in ["none", "deuteranopia", "protanopia"]:
        cdp.send("Emulation.setEmulatedVisionDeficiency", {"type": kind})
        views[kind] = base64.b64encode(page.screenshot()).decode("ascii")
    check(len(set(views.values())) == 3, "the simulation has changed nothing")
    cdp.send("Emulation.setEmulatedVisionDeficiency", {"type": "none"})
    page.set_viewport_size({"width": 1592, "height": 1752})
    page.set_content(
        "<style>*{margin:0}body{display:flex;gap:32px;background:#F7F5F0;font:500 28px/64px -apple-system,sans-serif;color:#121C26}"
        "img{display:block;width:780px}figcaption{padding-left:24px}</style>"
        + "".join(f'<figure><figcaption>{k.capitalize()}</figcaption><img src="data:image/png;base64,{views[k]}"></figure>' for k in ["deuteranopia", "protanopia"])
    )
    page.wait_for_function("() => [...document.images].every((i) => i.complete)")
    p.shot(page, "19-meetup-colorblind.png")
    ctx.close()

    # Inside WeChat, where nothing can be downloaded: a picture to hold down, and no claim that it was saved.
    ctx, page = p.page("wechat", moving=False, user_agent=WECHAT_UA, device_scale_factor=1)
    open_app(page, "10:30")
    tap(button(page.locator("[data-landmarks]"), "Arc 2000"))
    tap(button(page, "在这里碰头"))
    settle(page)
    tap(button(strip(page, "碰头"), "出票"))
    picture = page.get_by_role("img", name="汇合票", exact=True)
    picture.wait_for()
    check(picture.evaluate("(i) => i.src.startsWith('data:image/png') && i.naturalWidth === 1170"), "the ticket is not a picture")
    page.get_by_text("微信内请长按图片转发，或直接截屏。", exact=True).wait_for()
    check(button(page, "发送图片").count() == 0, "WeChat is offered a button that does nothing")
    p.data["wechatTicket"] = {"savableImage": True, "sendButton": False}
    ctx.close()


def part_evening(p):
    """11, 12, 18, and a fix that has grown old."""
    clear = p.data.setdefault("standsClear", {})
    ctx, page = p.page("390 evening")
    open_app(page, "15:15")
    tap(button(page, "回 UCPA"))
    tap(button(strip(page, "从哪里出发"), "Arc 1800"))
    settle(page)
    clear["11-return-1515-390.png"] = {"arc-1800-mille8": stands_clear(page, "arc-1800-mille8")}
    p.shot(page, "11-return-1515-390.png")

    open_app(page, "20:00")
    tap(button(page, "回 UCPA"))
    tap(button(strip(page, "从哪里出发"), "Col de la Chal"))
    settle(page)
    clear["12-after-dark-390.png"] = {"col-de-la-chal": stands_clear(page, "col-de-la-chal")}
    refusal = strip(page, "路线")
    calls = refusal.locator("a[href^='tel:']").evaluate_all(
        "(els) => els.map((a) => [a.getAttribute('href'), [...a.querySelectorAll('span')].map((s) => getComputedStyle(s)).some((s) => s.textDecorationLine === 'underline' && s.textDecorationThickness === '2px')])"
    )
    check(calls == [[RESCUE, True], [EMERGENCY, True]], f"after dark: {calls}")
    refusal.get_by_text("你在 Col de la Chal").wait_for()
    p.data["afterDark"] = {"telHrefs": [href for href, _ in calls], "underlined": True}
    p.shot(page, "12-after-dark-390.png")
    ctx.close()

    p.data["longTraps"] = {}
    for name, spot, candidate in [("Lys", ABOVE_LYS, "无名蓝道"), ("Premiers Virages", ABOVE_PREMIERS_VIRAGES, "无名绿道")]:
        ctx, page = p.page(f"390 {name}", geolocation=spot, permissions=["geolocation"])
        open_app(page, "10:30")
        tap(button(page, "回 UCPA"))
        tap(button(strip(page, "从哪里出发"), candidate))
        settle(page)
        route = strip(page, "路线")
        check(step_layout(page, 390) == name, f"the first step is not {name}")
        route.get_by_text("后段回不来，按指示转出", exact=True).wait_for()
        way_on = route.get_by_text(re.compile("^然后 ")).inner_text()
        p.data["longTraps"][name] = {"warning": "后段回不来，按指示转出", "next": way_on}
        if name == "Lys":
            p.shot(page, "18-long-trap-warning-390.png")
        ctx.close()

    # 15:10 on the mountain, with a fix that is six minutes old: no hour, and the question again.
    ctx, page = p.page("390 old fix", moving=False, device_scale_factor=1, geolocation=IN_ARC_2000, permissions=["geolocation"])
    open_app(page, "15:10")
    tap(button(page, "回 UCPA"))
    tap(button(strip(page, "从哪里出发"), "Arc 2000"))
    strip(page, "路线").wait_for()
    page.keyboard.press("Escape")
    home = page.locator(".anchor-home")
    fresh = home.inner_text()
    check("动身" in fresh, f"no hour beside a fresh fix: {fresh}")
    page.clock.set_fixed_time(int(time.time() * 1000) + 6 * 60_000)
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function("() => !document.querySelector('.anchor-home').textContent.includes('动身')")
    p.data["oldFix"] = {"fresh": " ".join(fresh.split()), "afterSixMinutes": " ".join(home.inner_text().split())}
    ctx.close()


def part_sos(p):
    """15, 16: help without a script, without the app, without a network."""
    sos = p.data.setdefault("sosChecks", {})
    hrefs = "(els) => els.map((e) => e.getAttribute('href'))"

    ctx, page = p.page("sos no js", java_script_enabled=False)
    page.goto(f"{BASE}sos.html", wait_until="load")
    tels = page.locator("a[href^='tel:']").evaluate_all(hrefs)
    check(tels == [RESCUE, EMERGENCY], f"sos.html without a script: {tels}")
    p.shot(page, "15-sos-nojs-390.png")
    cards = {}
    for card in FRENCH_CARDS:
        article = page.locator(f"#{card}")
        check(not article.is_visible(), f"{card} is open before anybody asked")
        page.locator(f"a[href='#{card}']").click()
        article.wait_for(state="visible")
        check(not page.locator("main").is_visible(), f"{card}: the page behind it can still be reached")
        if card == "fr-injured":
            p.shot(page, "16-sos-card-nojs-390.png")
        article.get_by_role("link", name="返回", exact=True).click()
        article.wait_for(state="hidden")
        page.locator("main").wait_for(state="visible")
        cards[card] = "opened and closed"
    sos["noJs"] = {"telHrefs": tels, "cards": cards}
    ctx.close()

    ctx, page = p.page("app blocked", expect_blocked=True)
    page.route("**/assets/*.js", lambda route: route.abort())
    page.goto(BASE, wait_until="load")
    page.locator("#static-sos-link").click()
    page.wait_for_url("**/sos.html")
    tels = page.locator("a[href^='tel:']").evaluate_all(hrefs)
    check(tels == [RESCUE, EMERGENCY] and page.locator("a[href^='tel:']").first.is_visible(), f"behind the static link: {tels}")
    sos["mainBundleBlocked"] = {"clickedThrough": True, "url": page.url, "telHrefs": tels}
    ctx.close()

    # The licence is asked for as a page, the way a tap on it does. Without the precache the app itself would answer.
    ctx, page = p.page("offline")
    page.goto(BASE, wait_until="load")
    page.evaluate("() => navigator.serviceWorker.ready.then(() => true)")
    page.wait_for_function("() => navigator.serviceWorker.controller !== null")
    ctx.set_offline(True)
    page.goto(f"{BASE}sos.html?from=singlemessage", wait_until="load")
    tels = page.locator("a[href^='tel:']").evaluate_all(hrefs)
    check(tels == [RESCUE, EMERGENCY], f"offline: {tels}")
    sos["offlineWeChatQuery"] = {"url": page.url, "telHrefs": tels}
    page.goto(f"{BASE}fonts/OFL-B612.txt", wait_until="load")
    check("SIL OPEN FONT LICENSE" in page.locator("body").inner_text().upper(), "the licence of the font does not open offline")
    p.data["offlineLicence"] = page.url
    ctx.close()


PARTS = [part_route, part_meetup, part_evening, part_idle, part_sos]


def run(index):
    """In a process of its own. A failure comes back as text, with what was seen until then."""
    started = time.time()
    with sync_playwright() as playwright:
        p = Part(playwright)
        failure = None
        try:
            PARTS[index](p)
        except Exception as error:  # noqa: BLE001 - reported and turned into exit code 1 by the parent
            failure = f"{PARTS[index].__name__}: {type(error).__name__}: {error}"
        finally:
            p.browser.close()
        return {"captures": p.captures, "errors": p.errors, "data": p.data, "failure": failure, "seconds": round(time.time() - started)}


def merge(into, more):
    for key, value in more.items():
        if isinstance(value, dict) and isinstance(into.get(key), dict):
            merge(into[key], value)
        else:
            into[key] = value


def wait_server(server, timeout=15.0):
    end = time.time() + timeout
    while time.time() < end:
        check(server.poll() is None, f"the preview server has stopped; is port {PORT} taken?")
        try:
            with urllib.request.urlopen(BASE, timeout=1.5) as answer:
                if answer.status == 200:
                    return
        except OSError:
            time.sleep(0.1)
    raise RuntimeError(f"no answer from {BASE}")


def main(only):
    chosen = [i for i, part in enumerate(PARTS) if not only or part.__name__ in only]
    check(len(chosen) == (len(only) or len(PARTS)), f"unknown part in {only}")
    OUT.mkdir(parents=True, exist_ok=True)
    worker = (ROOT / "dist/sw.js").read_text(encoding="utf-8")
    check("fonts/OFL-B612.txt" in worker, "dist/sw.js does not precache fonts/OFL-B612.txt")
    started = time.time()
    server = subprocess.Popen(
        ["pnpm", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"],
        cwd=str(ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        wait_server(server)
        with ProcessPoolExecutor(WORKERS) as pool:
            results = list(pool.map(run, chosen))
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()

    report = {"captures": sorted(name for r in results for name in r["captures"]), "renderer": f"ANGLE {ANGLE}", "precachesFontLicence": True}
    for r in results:
        merge(report, r["data"])
    report["consoleErrors"] = [e for r in results for e in r["errors"]]
    report["failures"] = [r["failure"] for r in results if r["failure"]]
    if not only and not report["failures"] and len(report["captures"]) != 19:
        report["failures"].append(f"{len(report['captures'])} captures instead of 19")
    text = json.dumps(report, indent=2, ensure_ascii=False)
    if not only:
        (OUT / "portfolio-report.json").write_text(text + "\n", encoding="utf-8")
    print(text)
    parts = {PARTS[i].__name__: r["seconds"] for i, r in zip(chosen, results)}
    print(f"{time.time() - started:.0f} s, side by side: {parts}", file=sys.stderr)
    if report["consoleErrors"] or report["failures"]:
        print("FAIL", *report["failures"], *report["consoleErrors"], sep="\n  ", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv[1:])
