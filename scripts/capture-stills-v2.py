#!/usr/bin/env python3
"""Capture real WebGL 16:10 bare stills (public/stills-v2/*.webp) and Gate V2-3 WebGL proofs."""
import base64
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
STILLS_DIR = ROOT / "public/stills-v2"
PROOF_DIR = ROOT / "docs/v2/webgl-gate3"
STILLS_DIR.mkdir(parents=True, exist_ok=True)
PROOF_DIR.mkdir(parents=True, exist_ok=True)

PORT = 4198
URL = f"http://127.0.0.1:{PORT}/scripts/webgl-bench.html"
MAX_STILLS_BYTES = 480_000


def wait_server(url: str, timeout: float = 20.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Vite dev server did not respond at {url}")


def main():
    proc = subprocess.Popen(
        ["pnpm", "exec", "vite", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    console_errors = []
    report = {"stills": {}, "proofs": {}, "zeroFps": None, "consoleErrors": []}
    try:
        wait_server(URL)
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            )
            # 1. Capture 4 bare 16:10 WebP stills at 1920x1200 (1x DPR -> 1920x1200 pixels)
            ctx_still = browser.new_context(viewport={"width": 1920, "height": 1200}, device_scale_factor=1)
            page = ctx_still.new_page()
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: console_errors.append(str(e)))
            page.goto(f"{URL}?dpr=1", wait_until="networkidle")
            page.wait_for_function("window.__benchReady === true", timeout=30000)

            stills_total = 0
            for vp in ["front-core", "back-bowl", "front-1800", "front-peisey"]:
                stats = page.evaluate("(vp) => window.__bench.showBare(vp)", vp)
                # Use Playwright screenshot + PIL or Chromium WebP? Use Chromium page.screenshot then PIL webp OR direct canvas!
                # Wait: preserveDrawingBuffer is false in Three.js, so page.screenshot(type="png") is 100% reliable!
                png_bytes = page.screenshot(type="png")
                # Encode WebP via Chromium offscreen canvas from the PNG bytes -> 100% guaranteed non-blank WebP!
                b64_png = base64.b64encode(png_bytes).decode("ascii")
                webp_data_url = page.evaluate(
                    """async (b64) => {
                      const img = new Image();
                      img.src = 'data:image/png;base64,' + b64;
                      await img.decode();
                      const c = document.createElement('canvas');
                      c.width = img.width; c.height = img.height;
                      c.getContext('2d').drawImage(img, 0, 0);
                      return c.toDataURL('image/webp', 0.82);
                    }""",
                    b64_png,
                )
                webp_bytes = base64.b64decode(webp_data_url.split(",", 1)[1])
                out_path = STILLS_DIR / f"{vp}.webp"
                out_path.write_bytes(webp_bytes)
                stills_total += len(webp_bytes)
                report["stills"][vp] = {"bytes": len(webp_bytes), "stats": stats}
            report["stillsTotalBytes"] = stills_total
            ctx_still.close()

            # 2. Capture 390x844 @ 2x DPR mobile WebGL proofs
            ctx_mob = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            page_m = ctx_mob.new_page()
            page_m.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page_m.on("pageerror", lambda e: console_errors.append(str(e)))
            page_m.goto(f"{URL}?dpr=2", wait_until="networkidle")
            page_m.wait_for_function("window.__benchReady === true", timeout=30000)

            for vp in ["front-core", "back-bowl", "front-1800", "front-peisey"]:
                stats = page_m.evaluate("(vp) => window.__bench.showIdle(vp)", vp)
                page_m.screenshot(path=str(PROOF_DIR / f"webgl-{vp}-390.png"))
                report["proofs"][vp] = stats

            report["zeroFps"] = page_m.evaluate("() => window.__bench.checkZeroFps(1200)")
            report["proofs"]["activeRoute"] = page_m.evaluate("() => window.__bench.showReturnRoute()")
            page_m.screenshot(path=str(PROOF_DIR / "webgl-active-route-390.png"))

            report["proofs"]["meetupDual"] = page_m.evaluate("() => window.__bench.showMeetup()")
            page_m.screenshot(path=str(PROOF_DIR / "webgl-meetup-dual-390.png"))
            ctx_mob.close()

            # 3. Capture 1440x900 desktop WebGL proof
            ctx_desk = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page_d = ctx_desk.new_page()
            page_d.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page_d.on("pageerror", lambda e: console_errors.append(str(e)))
            page_d.goto(f"{URL}?dpr=1", wait_until="networkidle")
            page_d.wait_for_function("window.__benchReady === true", timeout=30000)
            report["proofs"]["desktop"] = page_d.evaluate("() => window.__bench.showIdle('front-core')")
            page_d.screenshot(path=str(PROOF_DIR / "webgl-desktop-1440.png"))
            ctx_desk.close()

            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()

    report["consoleErrors"] = console_errors
    (PROOF_DIR / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    if console_errors:
        print("FAIL: console errors detected", file=sys.stderr)
        sys.exit(1)
    if report["stillsTotalBytes"] > MAX_STILLS_BYTES:
        print(f"FAIL: stills total {report['stillsTotalBytes']} > {MAX_STILLS_BYTES}", file=sys.stderr)
        sys.exit(1)
    if report["zeroFps"]["delta"] != 0:
        print(f"FAIL: not 0 fps after settle: {report['zeroFps']}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
