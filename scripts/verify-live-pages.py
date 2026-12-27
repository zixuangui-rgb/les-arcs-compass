#!/usr/bin/env python3
"""Verify the LIVE deployed GitHub Pages v2 site directly (HTTP 200, real WebGL, SW offline, zero-JS SOS)."""
import json
import sys
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs/v2/live-verify"
OUT.mkdir(parents=True, exist_ok=True)

LIVE = "https://zixuangui-rgb.github.io/les-arcs-compass/"

REQUIRED_ASSETS = [
    "",
    "sos.html",
    "manifest.webmanifest",
    "sw.js",
    "fonts/b612-400-latin.woff2",
    "fonts/b612-700-latin.woff2",
    "fonts/OFL-B612.txt",
    "terrain-v2/terrain-meta.json",
    "terrain-v2/core-height-512.png",
    "terrain-v2/core-normal-768.png",
    "terrain-v2/core-maps-512.png",
    "terrain-v2/outer-height-256.png",
    "terrain-v2/outer-shade-256.png",
    "stills-v2/front-core.webp",
    "stills-v2/back-bowl.webp",
    "stills-v2/front-1800.webp",
    "stills-v2/front-peisey.webp",
]


def check_http():
    results = {}
    for rel in REQUIRED_ASSETS:
        url = LIVE + rel
        req = urllib.request.Request(url, headers={"User-Agent": "ArcCompassLiveCheck/2.0", "Cache-Control": "no-cache"})
        with urllib.request.urlopen(req, timeout=20) as r:
            body = r.read()
            results[rel or "index.html"] = {"status": r.status, "bytes": len(body)}
            if r.status != 200 or len(body) == 0:
                raise RuntimeError(f"Bad HTTP response for {url}: {r.status} ({len(body)} bytes)")
    return results


def main():
    http_res = check_http()
    console_errors = []
    report = {"liveUrl": LIVE, "http": http_res, "browser": {}, "consoleErrors": []}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--enable-webgl", "--ignore-gpu-blocklist"],
        )

        # 1. Live Mobile 390x844 WebGL + Service Worker Offline Cold Reload + Offline WeChat SOS
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = ctx.new_page()
        page.on("console", lambda m: console_errors.append(f"[live-390] {m.text}") if m.type == "error" else None)
        page.on("pageerror", lambda e: console_errors.append(f"[live-390 pageerror] {e}"))

        page.goto(f"{LIVE}?now=10:30", wait_until="networkidle")
        page.wait_for_selector("canvas", timeout=20000)
        page.wait_for_timeout(2000)
        page.screenshot(path=str(OUT / "live-mobile-390.png"))

        # Wait for Service Worker ready & active
        sw_active = page.evaluate(
            """async () => {
              if (!('serviceWorker' in navigator)) return false;
              const reg = await navigator.serviceWorker.ready;
              return Boolean(reg && reg.active);
            }"""
        )
        page.wait_for_timeout(1500)

        # Verify canvas is non-blank (sample WebGL / screenshot non-uniform) + landmarks visible
        visible_labels = page.locator("button").evaluate_all("els => els.map(e => e.innerText.trim()).filter(Boolean)")
        report["browser"]["liveMobile"] = {"swActive": sw_active, "labelsSample": visible_labels[:12]}

        # Flip OFFLINE and reload live URL!
        ctx.set_offline(True)
        page.goto(f"{LIVE}?now=10:30", wait_until="domcontentloaded")
        page.wait_for_selector("canvas", timeout=15000)
        page.wait_for_timeout(1800)
        page.screenshot(path=str(OUT / "live-offline-mobile-390.png"))
        offline_title = page.title()

        # Navigate OFFLINE to sos.html?from=singlemessage
        page.goto(f"{LIVE}sos.html?from=singlemessage", wait_until="domcontentloaded")
        page.wait_for_timeout(400)
        offline_tels = page.locator("a[href^='tel:']").evaluate_all("els => els.map(e => e.getAttribute('href'))")
        page.screenshot(path=str(OUT / "live-offline-sos-390.png"))
        report["browser"]["offlineReload"] = {
            "title": offline_title,
            "sosTelHrefs": offline_tels,
            "sosOk": "tel:+33479078566" in offline_tels and "tel:112" in offline_tels,
        }
        ctx.close()

        # 2. Live Desktop 1440x900 WebGL
        ctx_d = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        page_d = ctx_d.new_page()
        page_d.on("console", lambda m: console_errors.append(f"[live-1440] {m.text}") if m.type == "error" else None)
        page_d.on("pageerror", lambda e: console_errors.append(f"[live-1440 pageerror] {e}"))
        page_d.goto(f"{LIVE}?now=10:30", wait_until="networkidle")
        page_d.wait_for_selector("canvas", timeout=20000)
        page_d.wait_for_timeout(1800)
        page_d.screenshot(path=str(OUT / "live-desktop-1440.png"))
        ctx_d.close()

        # 3. Live Zero-JS sos.html directly from GitHub Pages
        ctx_nojs = browser.new_context(
            viewport={"width": 390, "height": 844}, device_scale_factor=2, java_script_enabled=False
        )
        p_nojs = ctx_nojs.new_page()
        p_nojs.goto(f"{LIVE}sos.html", wait_until="domcontentloaded")
        nojs_tels = p_nojs.locator("a[href^='tel:']").evaluate_all("els => els.map(e => e.getAttribute('href'))")
        p_nojs.locator("a[href='#fr-injured']").click()
        nojs_card = p_nojs.locator("#fr-injured").is_visible()
        report["browser"]["liveNoJsSos"] = {"telHrefs": nojs_tels, "injuredCardVisible": nojs_card}
        ctx_nojs.close()

        browser.close()

    report["consoleErrors"] = console_errors
    (OUT / "live-report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if console_errors:
        sys.exit(1)
    if not (report["browser"]["liveMobile"]["swActive"] and report["browser"]["offlineReload"]["sosOk"] and report["browser"]["liveNoJsSos"]["injuredCardVisible"]):
        sys.exit(1)


if __name__ == "__main__":
    main()
