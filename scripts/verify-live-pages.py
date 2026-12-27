#!/usr/bin/env python3
"""
ArcCompass v3 as it is deployed: every file answers and is the one in this checkout, and the page works in a real Chromium.

  python3 scripts/verify-live-pages.py                                   the public site
  python3 scripts/verify-live-pages.py --url http://127.0.0.1:4199/les-arcs-compass/     a local `pnpm preview --port 4199`

Reads only. The report and the screenshots go to docs/v3/live-verify, or to --out. Exits with 1 when any check fails.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import traceback
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

from playwright.sync_api import sync_playwright

from arc_browser import ROOT, Watch, box, camera, dials, drag, home_places_off_screen, launch, overlap, service_worker_controls, wait_map_ready

LIVE = "https://zixuangui-rgb.github.io/les-arcs-compass/"
PUBLIC = ROOT / "public"
PAGES = ["index.html", "sos.html", "sw.js", "manifest.webmanifest"]
# Folder, ending, and how many there have to be. A file missing here would be missing there without a word.
LAYERS = [("map-v3", "*.geojson", 9), ("glyphs", "**/*.pbf", 4), ("dem-v3", "**/*.png", 22), ("fonts", "*", 3)]
PHONE = {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2, "has_touch": True, "is_mobile": True}
SIZES = {"mobile-390": PHONE, "mobile-se-375": {**PHONE, "viewport": {"width": 375, "height": 667}}, "desktop-1440": {"viewport": {"width": 1440, "height": 900}}}


def fetch(url: str) -> tuple[int, bytes]:
    # A query of its own, so that no cache on the way answers with yesterday's file.
    request = urllib.request.Request(f"{url}?check={hashlib.sha1(url.encode()).hexdigest()[:8]}", headers={"User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, b""
    except OSError as error:
        return 0, str(error).encode()


def check_files(base: str) -> list[dict]:
    checks = []
    with ThreadPoolExecutor(8) as pool:
        for name, (status, body) in zip(PAGES, pool.map(lambda n: fetch(base + n), PAGES)):
            checks.append({"name": f"http-{name}", "ok": status == 200 and len(body) > 100, "detail": f"status={status}, bytes={len(body)}"})
            if name == "sw.js":
                missing = [part for part in ("map-v3/pistes.geojson", "dem-v3/12/", "glyphs/", "sos.html") if part.encode() not in body]
                checks.append({"name": "service-worker-precaches-the-map", "ok": not missing, "detail": f"missing={missing}"})
        for folder, pattern, count in LAYERS:
            files = sorted(f for f in (PUBLIC / folder).glob(pattern) if f.is_file() and not f.name.startswith("."))
            urls = [base + urllib.parse.quote(f.relative_to(PUBLIC).as_posix()) for f in files]
            wrong = []
            for file, (status, body) in zip(files, pool.map(fetch, urls)):
                if status != 200:
                    wrong.append(f"{file.name}: {status}")
                elif body != file.read_bytes():
                    wrong.append(f"{file.name}: another version")
            checks.append({"name": f"http-{folder}", "ok": len(files) == count and not wrong, "detail": f"{len(files) - len(wrong)}/{count} answer with the file of this checkout{', wrong: ' + '; '.join(wrong[:5]) if wrong else ''}"})
    return checks


def check_page(job: tuple[str, str, str]) -> list[dict]:
    """One screen size, or the page without scripts, in a browser of its own."""
    base, name, out = job
    checks: list[dict] = []

    def record(what: str, ok: bool, detail: str = "") -> None:
        checks.append({"name": f"{what}-{name}", "ok": bool(ok), "detail": detail})

    with sync_playwright() as p:
        browser = launch(p)
        try:
            if name == "nojs":
                page = browser.new_context(viewport=PHONE["viewport"], java_script_enabled=False).new_page()
                page.goto(base + "sos.html", wait_until="domcontentloaded")
                record("sos-dials-both-numbers", dials(page))
                page.locator("a[href='#fr-injured']").click()
                record("sos-shows-the-french-card", page.locator("#fr-injured").is_visible())
                page.screenshot(path=f"{out}/live-sos-nojs.png")
                return checks
            page = browser.new_context(**SIZES[name]).new_page()
            watch = Watch(page, base)
            page.goto(f"{base}?now=10:30", wait_until="domcontentloaded")
            start = wait_map_ready(page)
            page.screenshot(path=f"{out}/live-{name}.png")
            canvas = "canvas.maplibregl-canvas"
            webgl2 = page.evaluate(f"() => Boolean(document.querySelector('{canvas}').getContext('webgl2'))")
            size = box(page, canvas)
            record("webgl2-canvas", webgl2 and start["pitch"] > 40 and size["width"] >= page.viewport_size["width"], f"webgl2={webgl2}, pitch={start['pitch']:.0f}")
            record("sidebar-closed", page.locator("#destination-sidebar").get_attribute("data-open") == "false")
            lost = home_places_off_screen(page)
            record("home-view-frames-ucpa-to-summit", not lost, f"outside={lost}")
            sos, credits = box(page, "#static-sos-link"), box(page, ".maplibregl-ctrl-attrib")
            record("sos-clear-of-attribution", not overlap(sos, credits), f"sos={sos}, attribution={credits}")
            middle = (page.viewport_size["width"] / 2, page.viewport_size["height"] / 2)
            moved = drag(page, middle, (middle[0] - 110, middle[1] - 90))
            page.wait_for_timeout(700)
            back = math.dist(camera(page)["center"], moved["center"])
            record("drag-pan-no-snapback", math.dist(moved["center"], start["center"]) > 0.004 and back < 0.0005, f"after settling={back:.5f} deg")
            record("zero-external-requests", not watch.external, f"external={watch.external[:3]}")
            if name == "mobile-390":
                record("service-worker-controlling", service_worker_controls(page))
                page.context.set_offline(True)
                page.goto(f"{base}?now=10:30", wait_until="domcontentloaded")
                record("offline-cold-reload", wait_map_ready(page)["zoom"] > 11)
                page.screenshot(path=f"{out}/live-offline-{name}.png")
                page.goto(f"{base}sos.html?from=singlemessage", wait_until="domcontentloaded")
                record("offline-sos-dials-both-numbers", dials(page))
            record("zero-console-errors", not watch.errors, f"errors={watch.errors[:4]}")
            record("zero-failed-requests", not watch.failed, f"failed={watch.failed[:4]}")
        except Exception:
            record("ran-to-the-end", False, traceback.format_exc(limit=-2))
        finally:
            browser.close()
    return checks


def main() -> None:
    parser = argparse.ArgumentParser(description="Checks a deployed ArcCompass v3.")
    parser.add_argument("--url", default=LIVE, help=f"where it is deployed (default: {LIVE})")
    parser.add_argument("--out", type=Path, default=ROOT / "docs" / "v3" / "live-verify", help="for the report and the screenshots")
    args = parser.parse_args()
    base = args.url.split("?")[0].rstrip("/") + "/"
    args.out.mkdir(parents=True, exist_ok=True)

    checks = check_files(base)
    # Without the files there is no page worth waiting for.
    if all(c["ok"] for c in checks if c["name"].startswith("http-")):
        jobs = [(base, name, str(args.out)) for name in (*SIZES, "nojs")]
        with ProcessPoolExecutor(max_workers=len(jobs)) as pool:
            for found in pool.map(check_page, jobs):
                checks += found
    else:
        checks.append({"name": "browser", "ok": False, "detail": "not started: files are missing or from another version. Is v3 deployed?"})

    for c in checks:
        print(f"[{'PASS' if c['ok'] else 'FAIL'}] {c['name']}" + (f" — {c['detail']}" if c["detail"] else ""))
    bad = sum(not c["ok"] for c in checks)
    (args.out / "live-report.json").write_text(json.dumps({"url": base, "checks": checks}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nSUMMARY: {len(checks) - bad}/{len(checks)} checks passed for {base}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
